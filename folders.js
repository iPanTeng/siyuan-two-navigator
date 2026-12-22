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
  if(!['scan','mark','unmark'].includes(action))throw Error('未知转换操作')
  const rows=action==='scan'
    ?[...info.values()].filter(r=>r.book===targets[0].book&&r.kind!=='book'&&r.placement!=='invalid'&&r.count>0)
    :[...new Set(targets)].filter(r=>r.kind!=='book')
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

function createFolderService({request,newId,canWrite,token,getDepth=()=>0}){
  function check(origin){
    if(!canWrite(origin))throw Error('当前只读或插件已停用')
  }
  async function verify(row,origin){
    check(origin)
    if(row.placement==='invalid')throw Error('文档标记异常，请刷新后核对')
    const where=await request('/api/filetree/getPathByID',{id:row.id})
    if(where?.notebook!==row.book||where.path!==row.path)throw Error('文档已移动，请刷新后重选')
    check(origin)
    const attrs=verifyFolderAttrs(await request('/api/attr/getBlockAttrs',{id:row.id}),row.id)
    if(attrs['custom-hidden']==='true')throw Error('文档已隐藏，请刷新后重选')
    if(row.depthLimit!==undefined&&row.depthLimit!==getDepth())throw Error('目录层级已变化，请刷新后重选')
    if(attrs.title&&attrs.title!==row.title)throw Error('标题已变更，请刷新后重选')
    return attrs
  }
  async function inspect(row){
    const placement=readPlacement(await verify(row))
    const sourceDepth=row.path.split('/').length-1,depthLimit=getDepth()
    return {placement,sourceDepth,depthLimit,kind:resolveKind(placement,sourceDepth,depthLimit)}
  }
  async function menuPlacement({notebookId,id,path}){
    check()
    const where=await request('/api/filetree/getPathByID',{id})
    if(!where?.path||where.notebook!==notebookId||path&&path!==where.path||
       !where.path.endsWith('/'+id+'.sy'))throw Error('文档已移动')
    check()
    const attrs=verifyFolderAttrs(await request('/api/attr/getBlockAttrs',{id}),id)
    check()
    if(attrs['custom-hidden']==='true')throw Error('文档已隐藏')
    const depthLimit=getDepth(),placement=readPlacement(attrs)
    return {title:attrs.title,path:where.path,placement,depthLimit,
      kind:resolveKind(placement,where.path.split('/').length-1,depthLimit)}
  }
  async function currentKind(row){return (await inspect(row)).kind}
  const conversionCandidates=(info,targets,action,signal)=>
    collectCandidates(info,targets,action,signal,inspect)
  async function setFolders(rows,enabled,progress=()=>{},alive=()=>true,origin=token?.()){
    const done=[],failed=[],skipped=[]
    const unique=[...new Map(rows.map(r=>[r.id,r])).values()]
    for(const row of unique){
      try{
        if(!['note','folder'].includes(row.kind))throw Error('只能转换文档')
        if(!alive())throw Error('导航已关闭')
        const before=await verify(row,origin)
        if(!alive())throw Error('导航已关闭')
        check(origin)
        const actual=readPlacement(before)
        if(before[folderKey]===String(enabled))skipped.push(row)
        else{
          if(row.placement!==undefined&&row.placement!==actual)throw Error('标记已变化，请刷新后重选')
          let writeError
          try{await request('/api/attr/setBlockAttrs',{id:row.id,attrs:{[folderKey]:String(enabled)}})}
          catch(error){writeError=error}
          // The response can be lost after commit. Never repeat a write to find out.
          if(!alive())throw Error('导航已关闭，请核对标记')
          const after=await verify(row,origin)
          if(after[folderKey]!==String(enabled))throw writeError||Error('标记回读与操作不符')
          done.push(row)
        }
      }catch(error){failed.push({row,reason:error.message})}
      progress(done.length+failed.length+skipped.length,unique.length)
    }
    return {done,failed,skipped}
  }
  async function createDocument(parent,title,origin=token?.()){
    check(origin)
    title=title.trim()
    if(!title)throw Error('请输入名称')
    if(parent.kind!=='book'){
      const current=await inspect(parent)
      if(current.kind!==parent.kind||parent.placement!==undefined&&current.placement!==parent.placement)
        throw Error('父文档类型已变化，请刷新重选')
    }
    const id=newId()
    if(!/^\d{14}-[a-z0-9]{7}$/.test(id))throw Error('无法生成文档 ID')
    check(origin)
    const row={id,parentId:parent.id,book:parent.book,title,kind:'note',count:0,
      path:parent.path.replace(/(?:\.sy|\/)$/,'')+'/'+id+'.sy',label:parent.label+' / '+title}
    row.sourceDepth=row.path.split('/').length-1
    row.depthLimit=getDepth()
    applyPlacement(row,'auto')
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
    const row=await createDocument(parent,title,origin)
    const result=await setFolders([row],true,undefined,undefined,origin)
    return {id:row.id,row,marked:!result.failed.length,result}
  }
  return {createDocument,createFolder,setFolders,currentKind,inspect,menuPlacement,conversionCandidates}
}
// Shared across docks. Capture the requested direction at click time, not
// after a refresh (when the item may already be in the other pane).
function instantMarker({service,allow,changed,notify}){
  let pending=false
  async function markOne(row,alive=()=>true){
    if(!alive()||!['note','folder'].includes(row?.kind))return
    if(pending||!allow()){notify('正在保存、只读或目录待核对，请稍后重试。');return}
    pending=true
    const enabled=row.kind==='note'
    try{
      const result=await service.setFolders([row],enabled,undefined,alive)
      if(!alive())return
      if(result.failed.length||!(result.done[0]||result.skipped[0])){
        notify('标记未确认 · '+row.label+' · '+row.id+' · '+(result.failed[0]?.reason||'未收到结果'))
        changed()
        return
      }
      changed(row.id,enabled?'folder':'note')
      notify('✅ 已将「'+row.title+'」'+(enabled?'显示在目录栏':'显示在笔记栏'),1500)
    }finally{pending=false}
  }
  return {markOne,busy:()=>pending}
}
module.exports={collectCandidates,describeTarget,folderKey,describeRows,createFolderService,instantMarker,reconcileFolderKinds,prepareDisplayRows}
