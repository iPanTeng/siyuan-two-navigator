const {documentLocation,verifyFolderAttrs,markerKind,folderKey,readPlacement,displayPlacement,resolveKind,applyPlacement}=require('./document-tree')
// After a mark and an immediate unmark, an old index may match the final
// state before the intermediate mark arrives. Verify each proposed pane
// change, even if a previous refresh agreed. Unchanged rows require no I/O.
async function reconcileFolderKinds(rows,find,request,signal){
  return prepareDisplayRows(rows,find,request,signal)
}

async function prepareDisplayRows(rows,find,request,signal,confirmedKinds){
  signal.throwIfAborted()
  if(!find&&!confirmedKinds?.size)return rows
  const changed=[]
  let result=rows
  rows.forEach((row,i)=>{
    if(row.kind==='book')return
    const old=find?.(row.id)
    const prior=old?.placement??old?.kind??confirmedKinds?.get(row.id)
    if(row.placement==='invalid')return // Already re-read by readTree.
    if(!prior||prior===(row.placement??row.kind))return
    if(result===rows)result=rows.slice()
    changed.push(result[i]={...row})
  })
  for(let i=0;i<changed.length;i+=4){
    signal.throwIfAborted()
    await Promise.all(changed.slice(i,i+4).map(async row=>{
      const attrs=await request('/api/attr/getBlockAttrs',{id:row.id})
      signal.throwIfAborted()
      verifyFolderAttrs(attrs,row.id)
      if(row.sourceDepth)applyPlacement(row,displayPlacement(attrs))
      else row.kind=markerKind(attrs)
    }))
  }
  return result
}

// Paths for API checks follow actual parents, even where the left pane skips a note.
function describeRows(rows){
  const info=new Map(rows.map(r=>[r.id,{...r,count:0}]))
  if(info.size!==rows.length)throw Error('文档 ID 重复，请刷新目录')
  const find=id=>info.get(id)
  for(const row of info.values()){
    const parent=find(row.parentId)
    if(parent)parent.count++
    Object.assign(row,documentLocation(row,find))
  }
  return info
}

function describeTarget(id,find){
  const row=find(id)
  return row&&{...row,count:0,...documentLocation(row,find)}
}

// The SQL marker index can lag in either direction. Use the tree only for
// scope and paths, and check both kinds before filtering the confirmation list.
async function collectCandidates(info,targets,action,signal,readKind){
  if(!['mark','unmark'].includes(action))throw Error('未知转换操作')
  const rows=[...new Set(targets)].filter(r=>r.kind!=='book')
  const from=action==='unmark'?'folder':'note'
  const items=[]
  for(let i=0;i<rows.length;i+=4){
    signal?.throwIfAborted()
    const batch=rows.slice(i,i+4)
    const kinds=await Promise.all(batch.map(readKind))
    signal?.throwIfAborted()
    batch.forEach((row,j)=>{
      const current=kinds[j]
      if((current.kind??current)===from)items.push({...row,...(typeof current==='object'?current:{}),kind:from})
    })
  }
  return items
}

function createFolderService({request,newId,canWrite,token,getDepth=()=>0,layout,actions,load}){
  function check(origin){
    if(!canWrite(origin))throw Error('当前只读或插件已停用')
  }
  async function verifyTarget(row,origin){
    check(origin)
    if(row.placement==='invalid')throw Error('文档标记异常，请刷新后核对')
    const where=await request('/api/filetree/getPathByID',{id:row.id})
    if(where?.notebook!==row.book||where.path!==row.path)throw Error('文档已移动，请刷新后重选')
    check(origin)
    const attrs=verifyFolderAttrs(await request('/api/attr/getBlockAttrs',{id:row.id}),row.id)
    if(attrs['custom-hidden']==='true')throw Error('文档已隐藏，请刷新后重选')
    if(row.depthLimit!==undefined&&row.depthLimit!==getDepth())throw Error('目录层级已变化，请刷新后重选')
    return attrs
  }
  async function verify(row,origin){
    const attrs=await verifyTarget(row,origin)
    if(attrs.title&&attrs.title!==row.title)throw Error('标题已变更，请刷新后重选')
    return attrs
  }
  async function inspect(row){
    return placementFor(row,await verify(row))
  }
  function placementFor(row,attrs){
    if(layout){
      if(!layout.ready(row.book))throw Error('请先打开导航，核实当前笔记本')
      const kind=layout.kindFor(row.id,row.path)
      return {kind,placement:layout.kindFor(row.id),depthLimit:0,sourceDepth:row.path.split('/').length-1}
    }
    const placement=readPlacement(attrs)
    const sourceDepth=row.path.split('/').length-1,depthLimit=getDepth()
    return {placement,sourceDepth,depthLimit,kind:resolveKind(placement,sourceDepth,depthLimit)}
  }
  async function menuPlacement({notebookId,id,path}){
    const origin=token?.()
    check(origin)
    if(layout&&!layout.ready(notebookId))await load(notebookId)
    check(origin)
    const where=await request('/api/filetree/getPathByID',{id})
    if(!where?.path||where.notebook!==notebookId||path&&path!==where.path||
       !where.path.endsWith('/'+id+'.sy'))throw Error('文档已移动')
    check()
    const attrs=verifyFolderAttrs(await request('/api/attr/getBlockAttrs',{id}),id)
    check()
    if(attrs['custom-hidden']==='true')throw Error('文档已隐藏')
    check(origin)
    if(layout){
      const kind=layout.kindFor(id,where.path)
      return {title:attrs.title,path:where.path,placement:layout.kindFor(id),depthLimit:0,kind}
    }
    const depthLimit=getDepth(),placement=readPlacement(attrs)
    return {title:attrs.title,path:where.path,placement,depthLimit,
      kind:resolveKind(placement,where.path.split('/').length-1,depthLimit)}
  }
  async function currentKind(row){return (await inspect(row)).kind}
  const conversionCandidates=(info,targets,action,signal)=>
    collectCandidates(info,targets,action,signal,inspect)
  function capture(rows,origin=token?.()){
    return {rows,origin,base:layout.snapshot()}
  }
  async function setFolders(rows,enabled,progress=()=>{},alive=()=>true,origin=token?.(),scope,created){
    const unique=[...new Map(rows.map(r=>[r.id,r])).values()]
    const done=[],skipped=[]
    if(!unique.length)return {done,skipped,failed:[]}
    try{
      origin=scope?scope.origin:origin
      function guard(){
        check(origin)
        if(!alive())throw Error('操作已取消')
      }
      guard()
      const book=unique.every(r=>r.book===unique[0].book)?unique[0].book:undefined
      const target=enabled?'folder':'note'
      if(!scope)scope=capture(await load(book,{throwIfAborted:guard}),origin)
      guard()
      const index=describeRows(scope.rows)
      for(const row of unique){
        guard()
        if(!['note','folder'].includes(row.kind))throw Error('只能转换文档')
        const current=index.get(row.id)
        if(!current||current.book!==row.book||current.path!==row.path||current.title!==row.title)
          throw Error('文档已变化，请重新选择')
        const actual=await inspect(row)
        if(actual.kind!==current.kind||row.kind!==current.kind&&actual.kind!==target)
          throw Error('分栏已变化，请重新选择')
      }
      guard()
      const change=actions.preview(scope.rows,{book,roots:unique.map(r=>r.id),target,creating:!!created},origin,scope.base)
      progress(0,change.plan.size)
      await actions.commit(change,alive,created)
      guard()
      for(const row of unique)await verify(row,origin)
      guard()
      for(const id of change.plan.keys()){
        const row=index.get(id)
        ;(row.kind===target?skipped:done).push(row)
      }
      progress(change.plan.size,change.plan.size)
      return {done,failed:[],skipped,focus:unique[0].id}
    }catch(error){
      return {done:[],skipped:[],failed:unique.map(row=>({row,reason:error.message,code:error.code}))}
    }
  }
  async function createDocument(parent,title,origin=token?.()){
    check(origin)
    title=title.trim()
    if(!title)throw Error('请输入名称')
    return createByParent(parent,title,origin)
  }
  // SiYuan renders its own localized placeholder for an empty title.
  async function createUntitled(parent){
    const origin=token?.()
    check(origin)
    return createByParent(parent,'',origin)
  }
  async function createByParent(parent,title,origin){
    if(parent.kind!=='book'){
      // The editor can show a new title before getBlockAttrs catches up.
      // Direct child creation addresses the verified parent by ID.
      const directChild=parent.kind==='note'&&title===''
      const attrs=directChild?await verifyTarget(parent,origin):await verify(parent,origin)
      const current=placementFor(parent,attrs)
      if(current.kind!==parent.kind||parent.placement!==undefined&&current.placement!==parent.placement)
        throw Error('父文档类型已变化，请刷新重选')
    }
    const id=newId()
    if(!/^\d{14}-[a-z0-9]{7}$/.test(id))throw Error('无法生成文档 ID')
    check(origin)
    const row={id,parentId:parent.id,book:parent.book,title,kind:'note',count:0,
      path:parent.path.replace(/(?:\.sy|\/)$/,'')+'/'+id+'.sy',label:parent.label+' / '+title}
    row.sourceDepth=row.path.split('/').length-1
    row.depthLimit=0
    applyPlacement(row,'note')
    // Same create-by-parent contract as the 3.9 desktop client. No title-based lookup.
    try{
      const created=await request('/api/filetree/createDocByParent',{
        notebook:row.book,parentID:parent.kind==='book'?null:parent.id,
        id,title:{format:'plain',text:title},markdown:''
      })
      if(created?.id!==id||!(created.document||created.commitState==='committed'))throw Error('未收到创建确认')
    }catch(error){
      // A response can be lost after commit. Only accept the originally allocated ID.
      try{await verify(row,origin)}catch{
        const unknown=Error('未能确认新建结果，请先刷新核对，避免重复创建。文档 ID '+id+'。'+error.message)
        unknown.unconfirmedId=id
        throw unknown
      }
    }
    return row
  }
  async function createFolder(parent,title){
    const origin=token?.()
    if(parent.kind==='note')throw Error('请先将父文档显示在目录栏')
    const row=await createDocument(parent,title,origin)
    // Only this creation has a confirmed, newly allocated ID. Never replay the create request.
    const created={id:row.id,verify:()=>verify(row,origin)}
    const result=await setFolders([row],true,undefined,undefined,origin,undefined,created)
    return {id:row.id,row,marked:!result.failed.length,result}
  }
  return {capture,verify,createDocument,createUntitled,createFolder,setFolders,currentKind,inspect,menuPlacement,conversionCandidates}
}
// A manual browsing mark belongs to one document ID, regardless of its pane.
function instantMarker({service,db,allow,notify}){
  const group='folder-marks'
  let pending=false,cached,ids=new Set()
  function isMarked(id){
    const current=db.get(group).ids
    if(cached!==current){
      cached=current
      ids=new Set(current)
    }
    return ids.has(id)
  }
  async function markOne(row,alive=()=>true){
    if(!alive()||!['note','folder'].includes(row?.kind))return
    if(pending||!allow()){notify('正在保存、只读或目录待核对，请稍后重试。');return}
    pending=true
    try{
      const origin=db.token(),base=db.get(group)
      function guard(){
        if(!db.ok(group)||!db.editable(origin)||!allow(origin))throw Error('标记配置或当前工作空间不可用')
      }
      guard()
      const next=new Set(base.ids),enabled=!next.has(row.id)
      if(enabled)next.add(row.id)
      else next.delete(row.id)
      await service.verify(row,origin)
      if(!alive())return
      guard()
      const saved=await db.save(group,{ids:[...next].sort()},base)
      if(!alive())return
      guard()
      if(!saved||isMarked(row.id)!==enabled)throw Error('请刷新后核对')
      notify((enabled?'已标记为文件夹':'已取消文件夹标记')+'「'+row.title+'」',1500)
    }catch(error){
      if(alive())notify('标记未确认 · '+row.label+' · '+row.id+' · '+error.message)
    }finally{pending=false}
  }
  return {markOne,isMarked,busy:()=>pending}
}
module.exports={collectCandidates,describeTarget,folderKey,describeRows,createFolderService,instantMarker,reconcileFolderKinds,prepareDisplayRows}
