const {moveIndex}=require('./moves')
const {folderKey,readPlacement,displayPlacement,placementOf,projectPlacement,matchesPlacement,verifyFolderAttrs}=require('./document-tree')
// The request adapter returns only response.data. No write endpoints are used.
function matchesOldPath(hints,id,indexed,live,now){
  const hint=hints?.get(id)
  return !!live&&hint?.book===live.book&&hint.path===live.path&&
    hint.old.some(x=>x.path===indexed.path&&x.book===indexed.book&&x.expires>now)
}
function createHost(request,openById,history,getDepth=()=>0,onBooks,layout){
  function matches(row,attrs){
    if(!layout)return matchesPlacement(row,attrs)
    verifyFolderAttrs(attrs,row.id)
    return layout.kindFor(row.id,row.path)===row.kind&&
      (row.placement===undefined||layout.kindFor(row.id)===row.placement)
  }
  const check=signal=>signal?.throwIfAborted()
  const validId=id=>typeof id==='string'&&/^[a-z0-9-]+$/.test(id)
  async function placementIndex(signal,scope){
    const ids=new Map()
    if(scope&&![...scope].every(validId))throw Error('文档 ID 异常')
    const filter=scope?" AND block_id IN ('"+[...scope].join("','")+"')":''
    let cursor=''
    for(;;){
      check(signal)
      // Cursor values come exclusively from validated block IDs. The kernel may
      // enforce a smaller row cap than LIMIT, so a short page is not the end.
      const stmt="SELECT DISTINCT block_id, CASE WHEN count(*)=1 THEN min(value) ELSE 'invalid' END AS value "+
        "FROM attributes WHERE name='"+folderKey+"' AND block_id=root_id"+filter+
        " AND block_id > '"+cursor+"' GROUP BY block_id ORDER BY block_id LIMIT 256"
      const found=await request('/api/query/sql',{stmt})
      if(found==null||found.length===0)return ids
      if(!Array.isArray(found))throw new Error('文件夹属性读取失败')
      for(const {block_id:id,value} of found){
        const valid=scope?scope.has(id):/^\d{14}-[a-z0-9]{7}$/.test(id)
        if(!valid||id<=cursor)throw new Error('文件夹标记索引异常')
        const placement=typeof value==='string'?displayPlacement({[folderKey]:value}):'invalid'
        if(scope&&placement==='invalid')throw Error('排序范围内的标记异常，请先核对')
        ids.set(id,placement)
        cursor=id
      }
      if(scope&&scope.size===ids.size)return ids
    }
  }

  // A manual switch needs the real ancestor chain and the entire selected
  // subtree. Pin each ancestor lookup to the native ordering revision.
  async function branchSteps(notebook,id,signal){
    const location=await request('/api/filetree/locateDocTreeItem',{notebook,id})
    check(signal)
    const steps=location?.steps
    if(location?.box!==notebook||location.id!==id||!Array.isArray(steps)||steps.at(-1)?.id!==id)
      throw Error('文档位置已变化，请刷新后重选')
    const chain=new Map()
    let parent='',path='/'
    for(const step of steps){
      if(!validId(step?.id)||step.parentID!==parent||step.path!==path||typeof step.revision!=='string'||!step.revision||
         !Number.isSafeInteger(step.index)||!Number.isSafeInteger(step.total)||step.index<0||
         step.index>=step.total||chain.has(step.id)||step.id===notebook||step.id===parent)
        throw Error('无法核实文档父链，请刷新后重选')
      chain.set(parent,step)
      parent=step.id
      path=(path==='/'?'':path.slice(0,-3))+'/'+parent+'.sy'
    }
    return chain
  }

  async function children(notebook,parentID,signal,modes,step){
    const files=[]
    let revision,total,sortMode
    do{
      check(signal)
      const query={notebook,parentID,offset:step?.index??files.length,limit:step?1:1024}
      if(step||revision)query.revision=step?.revision??revision
      const page=await request('/api/filetree/listDocTreeRange',query)
      check(signal)
      if(!page || page.stale || page.box!==notebook || page.parentID!==parentID ||
         page.offset!==query.offset || !Number.isSafeInteger(page.total) || page.total<0 ||
         (total!==undefined && (page.total!==total || page.revision!==revision || page.effectiveSortMode!==sortMode))){
        throw new Error('读取时目录发生变动，请刷新')
      }
      if(step&&(page.path!==step.path||page.revision!==step.revision||page.total!==step.total||
         page.files?.length!==1||page.files[0]?.id!==step.id))
        throw Error('文档位置已变化，请刷新后重选')
      total=page.total
      sortMode=page.effectiveSortMode
      revision=page.revision
      const slice=page.files??[]
      if(!Array.isArray(slice)||files.length+slice.length>total||
         (!slice.length && files.length<total)||(!revision && total>slice.length)){
        throw new Error('思源返回的目录分页不完整')
      }
      for(const file of slice){
        if(!file?.id || !Number.isInteger(file.subFileCount) || file.subFileCount<0)
          throw new Error('无法识别思源文档树字段')
        files.push({id:file.id,title:file.name||'未命名',icon:file.icon||'',nested:file.subFileCount>0,sortMode})
      }
    }while(!step&&files.length<total)
    if(modes)modes[parentID||notebook]=sortMode
    return files
  }

  async function readTree(bookId,signal,modes,previewOnly=false,browse=false,branchId){
    const origin=layout?.token()
    check(signal)
    const {notebooks}=await request('/api/notebook/lsNotebooks',{})
    check(signal)
    onBooks?.(notebooks)
    const books=notebooks.filter(b=>!b.closed&&(!bookId||b.id===bookId))
    if(!books.length)return []
    // Never initialize a notebook or render the dock from a partial read.
    const chain=branchId&&bookId&&!browse&&layout?.ready(bookId)
      ?await branchSteps(bookId,branchId,signal):null
    const marked=layout?new Map():await placementIndex(signal)
    const groups=new Map(), seen=new Set(books.map(b=>b.id))
    const queue=books.map(b=>({notebook:b.id,parentID:''}))
    // Bound concurrency. Emit in native sibling order, independent of network timing.
    for(let i=0;i<queue.length;){
      const batch=queue.slice(i,i+4)
      const lists=await Promise.all(batch.map(job=>children(job.notebook,job.parentID,signal,modes,chain?.get(job.parentID))))
      batch.forEach(({notebook,parentID},j)=>{
        groups.set(parentID||notebook,lists[j])
        for(const file of lists[j]){
          if(seen.has(file.id))throw new Error('目录变动导致文档 ID 重复，请刷新')
          seen.add(file.id)
          if(file.nested)queue.push({notebook,parentID:file.id})
        }
      })
      i+=batch.length
    }
    check(signal)
    const rows=[]
    function append(id,parentId,title,kind,sortMode,icon){
      rows.push({id,parentId,title,kind,sortMode,icon,order:rows.length,
        ...(kind==='book'?{}:{placement:marked.get(id)??'auto',hasSubDocs:groups.has(id)})})
      for(const file of groups.get(id)||[]){
        append(file.id,id,file.title,'note',file.sortMode,file.icon)
      }
    }
    for(const b of books)append(b.id,null,b.name,'book',undefined,b.icon||'')
    if(chain){
      if(!seen.has(branchId))throw Error('未能核实所选分支，请刷新后重选')
      return layout.project(rows)
    }
    if(layout)return layout.prepare(rows,signal,origin,previewOnly,browse)
    // Verify only malformed index entries in the open scope. No bulk repair.
    const invalid=rows.filter(r=>r.placement==='invalid')
    for(let i=0;i<invalid.length;i+=4){
      check(signal)
      await Promise.all(invalid.slice(i,i+4).map(async row=>{
        try{
          const attrs=verifyFolderAttrs(await request('/api/attr/getBlockAttrs',{id:row.id}),row.id)
          row.placement=displayPlacement(attrs)
        }catch{/* Leave the row visibly invalid if verification is unavailable. */}
      }))
    }
    check(signal)
    return projectPlacement(rows,getDepth())
  }
  // An index commit also fires while editing paragraphs. Only compare document
  // metadata here, without visiting every parent or reading paragraph blocks.
  async function structureChanged(rows,signal){
    const books=new Set(rows.filter(r=>r.kind==='book').map(r=>r.id))
    const byId=new Map(rows.map(r=>[r.id,r]))
    const marked=layout?new Map():await placementIndex(signal)
    let cursor='',count=books.size
    for(;;){
      check(signal)
      const stmt="SELECT id,box,path,content FROM blocks WHERE type='d' AND id > '"+
        cursor+"' ORDER BY id LIMIT 512"
      const docs=await request('/api/query/sql',{stmt})
      if(!docs?.length)return count!==rows.length
      for(const doc of docs){
        if(!/^\d{14}-[a-z0-9]{7}$/.test(doc.id)||doc.id<=cursor)throw new Error('文档索引顺序异常')
        cursor=doc.id
        if(!books.has(doc.box))continue
        count++
        const row=byId.get(doc.id)
        const parent=doc.path.split('/').at(-2)||doc.box
        if(!row||row.parentId!==parent||row.title!==(doc.content||'未命名')||
           (layout?layout.kindFor(doc.id,doc.path)!==row.kind:(marked.get(doc.id)??'auto')!==placementOf(row)||row.depthLimit!==getDepth()))return true
      }
    }
  }
  function sortAncestors(plan){
    const path=plan.targets[0].path
    if(!validId(plan.book)||typeof path!=='string'||!path.startsWith('/')||!path.endsWith('.sy'))
      throw Error('排序路径异常')
    const parts=path.slice(1,-3).split('/')
    if(!parts.every(validId)||new Set([plan.book,...parts]).size!==parts.length+1||
      parts.at(-1)!==plan.id||(parts.at(-2)||plan.book)!==plan.group.id||plan.group.root!==(parts.length===1))
      throw Error('排序路径异常')
    return parts.slice(0,-1)
  }
  // This is a verification snapshot only. Sibling subtrees other than the
  // dragged item's are deliberately absent; never render it as the full tree.
  async function readSortScope(plan,guard=()=>{},after=false){
    guard()
    const ancestors=sortAncestors(plan)
    const {book,group}=plan,signal={throwIfAborted:guard}
    const [{notebooks},where,siblings]=await Promise.all([
      request('/api/notebook/lsNotebooks',{}),
      request('/api/filetree/getPathByID',{id:plan.id}),
      children(book,group.root?'':group.id,signal)
    ])
    guard()
    const notebook=notebooks.find(b=>b.id===book&&!b.closed)
    const item=siblings.find(row=>row.id===plan.id)
    if(!notebook||!item||where?.notebook!==book||where.path!==plan.targets[0].path)
      throw Error('笔记本或文档位置已变化，请刷新后重选')
    const rows=[{id:book,parentId:null,title:notebook.name,kind:'book',order:0}]
    for(let i=0;i<ancestors.length;i+=4){
      guard()
      const ids=ancestors.slice(i,i+4)
      const attrs=await Promise.all(ids.map(id=>request('/api/attr/getBlockAttrs',{id})))
      attrs.forEach((info,j)=>{
        if(typeof info?.title!=='string'||info['custom-hidden']==='true'||(info.id&&info.id!==ids[j]))
          throw Error('上级目录已变化或隐藏，请刷新后重选')
        rows.push({id:ids[j],parentId:rows.at(-1).id,title:info.title||'未命名',
          placement:layout?layout.kindFor(ids[j]):readPlacement(verifyFolderAttrs(info,ids[j])),order:rows.length})
      })
    }
    const seen=new Set([book,...ancestors])
    const start=rows.length
    function append(parentId,file){
      if(!validId(file.id)||seen.has(file.id))throw Error('文档 ID 异常或重复，请刷新')
      seen.add(file.id)
      rows.push({id:file.id,parentId,title:file.title,sortMode:file.sortMode,order:rows.length})
    }
    for(const file of siblings)append(group.id,file)
    const queue=item.nested?[item.id]:[]
    for(let i=0;i<queue.length;){
      const batch=queue.slice(i,i+4)
      const lists=await Promise.all(batch.map(id=>children(book,id,signal)))
      lists.forEach((list,j)=>{
        for(const file of list){
          append(batch[j],file)
          if(file.nested)queue.push(file.id)
        }
      })
      // A changed branch is already a conflict. Do not follow a growing tree
      // indefinitely or read unrelated subtrees after an external move.
      if(rows.length-start-siblings.length>plan.descendants.length)throw Error('子文档已变化，请刷新后重选')
      i+=batch.length
    }
    async function mark(chunk){
      const marked=await placementIndex(signal,new Set(chunk.map(r=>r.id)))
      for(const row of chunk)row.placement=marked.get(row.id)??'auto'
    }
    for(let i=start;!layout&&i<rows.length;){
      const batch=[]
      for(;i<rows.length&&batch.length<4;i+=128)batch.push(mark(rows.slice(i,i+128)))
      await Promise.all(batch)
    }
    // Reordering a long interval may overlap a hidden sibling being created.
    // The visible tree alone cannot prove that all sibling IDs are present.
    if(after)await checkIndexedScope(plan,guard)
    guard()
    return layout?layout.project(rows):projectPlacement(rows,getDepth())
  }
  // The visible document tree can omit hidden children. Cross-check the
  // affected sibling group, using IDs and paths from this notebook's index.
  async function checkIndexedScope(plan,guard){
    const ancestors=sortAncestors(plan)
    const expected=new Set(plan.group.items.map(([id])=>id))
    const hints=history?.current()
    const suspects=new Set()
    // A hint only pays for a fuller check. Never remove SQL rows on its authority.
    function investigate(id,message){
      if(!hints?.has(id))throw Error(message)
      suspects.add(id)
    }
    const prefix='/'+ancestors.map(id=>id+'/').join('')
    // Match by direct parent even under a stale ancestor prefix, then insist on
    // the exact path. Include unknown IDs so hidden siblings cannot slip by.
    const parentPattern=plan.group.root?'/':'%/'+plan.group.id+'/'
    let cursor=''
    for(;;){
      guard()
      const stmt="SELECT id,path FROM blocks WHERE type='d' AND box='"+plan.book+
        "' AND path LIKE '"+parentPattern+"%' AND path NOT LIKE '"+parentPattern+"%/%'"+
        " AND id > '"+cursor+"' ORDER BY id LIMIT 512"
      const docs=await request('/api/query/sql',{stmt})
      if(docs==null)break
      if(!Array.isArray(docs))throw Error('无法核对文档索引')
      if(!docs.length)break
      for(const {id,path} of docs){
        if(!validId(id)||id<=cursor||typeof path!=='string')throw Error('文档索引异常')
        cursor=id
        if(id===plan.book)continue // The notebook's own page isn't a sortable child.
        const parent=path.split('/').at(-2)||plan.book
        if(parent!==plan.group.id)continue
        if(!expected.has(id))investigate(id,'同级有未显示的文档，请核对原生文档树后再操作')
        if(path!==prefix+id+'.sy')investigate(id,'文档索引与目录不一致，请稍后刷新再试')
        expected.delete(id)
      }
    }
    for(const id of expected)investigate(id,'文档索引与目录不一致，请稍后刷新再试')
    if(!suspects.size)return
    const scope={parents:[plan.group.id],books:[plan.book],roots:[],kind:plan.kind,
      steps:[{targetId:plan.action.targetId}],ids:[plan.id,...suspects]}
    const {rows}=await readMoveScope(scope,guard,hints,plan.book)
    const idx=moveIndex(rows),siblings=idx.children(plan.group.id)
    const before=new Set(plan.group.items.map(([id])=>id))
    if(before.size!==siblings.length||siblings.some(r=>!before.has(r.id)))throw Error('同级目录已变化')
    for(const id of suspects){
      const loc=idx.location(idx.byId.get(id))
      if(loc.book!==plan.book||hints.get(id).book!==plan.book)throw Error('文档位置已变化')
    }
  }
  // Recheck real paths and attributes separately from the SQL marker index,
  // then re-read the sibling list immediately before sending a mutation.
  async function checkTargets(plan,guard=()=>{},rows=plan.targets){
    await checkIndexedScope(plan,guard)
    for(let i=0;i<plan.interval.length;i+=6){
      guard()
      await Promise.all(plan.interval.slice(i,i+6).map(async ([id,kind,placement])=>{
        const attrs=await request('/api/attr/getBlockAttrs',{id})
        if(!attrs||attrs['custom-hidden']==='true'||!matches({id,kind,placement,path:'/'+[...sortAncestors(plan),id].join('/')+'.sy'},attrs))
          throw Error('同级文档标记已变化，请刷新后重选')
      }))
    }
    guard()
    await Promise.all(plan.targets.filter(r=>r.kind!=='book').map(async row=>{
      const [where,attrs]=await Promise.all([
        request('/api/filetree/getPathByID',{id:row.id}),
        request('/api/attr/getBlockAttrs',{id:row.id})
      ])
      if(where?.notebook!==plan.book||where.path!==row.path||!attrs||
        attrs['custom-hidden']==='true'||(attrs.id!==undefined&&attrs.id!==row.id)||
        (attrs.title&&attrs.title!==row.title)||
        !matches(row,attrs)){
        throw Error('文档的位置、标题或标记已变化，请刷新后重选')
      }
    }))
    guard()
    const {group}=plan
    if(plan.interval.length>6)await checkIndexedScope(plan,guard)
    if(plan.kind==='note'){
      const byId=new Map(rows.map(r=>[r.id,r]))
      await checkPinnedNotes([plan.id,plan.action.targetId],id=>byId.get(id),{throwIfAborted:guard})
    }
    const list=await children(plan.book,group.root?'':group.id,{throwIfAborted:guard})
    if(list.length!==group.items.length||list.some((r,i)=>{
      const [id,title,,mode]=group.items[i]
      return r.id!==id||r.title!==title||r.sortMode!==mode
    }))throw Error('同级顺序或排序方式已变化，请刷新后重选')
  }
  async function readPins(signal){
    check(signal)
    const items=await request('/api/filetree/getPinnedDocs',{})
    check(signal)
    if(!Array.isArray(items))throw Error('无法读取思源置顶列表')
    // A box document shares the notebook ID but has its own title and icon.
    // All other pins resolve against the current tree, including after a move.
    return items.filter(p=>p&&!p.unavailable&&validId(p.notebook)&&validId(p.id))
      .map(({id,notebook,path,name,icon})=>id===notebook&&path==='/'+id+'.sy'
        ?{id,notebook,rootDoc:true,title:name||'未命名',icon:icon||''}
        :{id,notebook})
  }
  // Read all open books for the two projections, but certify only affected groups.
  // The parent listing can omit hidden siblings and has no row for an empty group.
  async function checkPinnedNotes(ids,find,signal){
    const pins=new Set((await readPins(signal)).filter(p=>!p.rootDoc).map(p=>p.id))
    for(const id of ids){
      for(let r=find(id);r?.kind==='note';r=find(r.parentId)){
        if(pins.has(r.id))throw Error('已固定分组不参与移动，请先取消置顶')
      }
    }
  }
  async function readMoveScope(plan,guard,hints,onlyBook){
    const signal={throwIfAborted:guard},modes=Object.create(null)
    guard()
    const rows=await readTree(onlyBook,signal,modes)
    const idx=moveIndex(rows),get=id=>idx.byId.get(id)
    const touches=new Set([...plan.ids,...plan.parents,...plan.steps.map(step=>step.targetId)])
    const groups=new Set(plan.parents)
    for(const id of plan.roots){
      groups.add(id)
      for(const [child] of idx.descendants(id))groups.add(child)
    }
    for(const id of [...touches]){
      if(!get(id))throw Error('文档已移除、隐藏或笔记本已关闭')
      for(let r=get(id);r;r=get(r.parentId))touches.add(r.id)
    }
    // The path index can be current while the folder attribute index
    // still predates a change to a descendant that was not selected.
    for(const id of groups)touches.add(id)
    // Native moves update the tree before the SQL path index commits.
    const staleIndex=message=>Object.assign(Error(message),{code:'NAV_INDEX_LAG'})
    const expected=new Map()
    for(const id of groups){
      for(const row of idx.children(id))expected.set(row.id,idx.location(row))
    }
    const matched=new Set(),lagged=new Set()
    for(const book of plan.books){
      if(!/^\d{14}-[a-z0-9]{7}$/.test(book)||get(book)?.kind!=='book')throw Error('笔记本不可用')
      let cursor=''
      for(;;){
        guard()
        const stmt="SELECT id,path FROM blocks WHERE type='d' AND box='"+book+"' AND id > '"+cursor+"' ORDER BY id LIMIT 512"
        const docs=await request('/api/query/sql',{stmt})
        if(docs==null)break
        if(!Array.isArray(docs))throw Error('无法检查目录索引')
        if(!docs.length)break
        for(const {id,path} of docs){
          if(!validId(id)||id<=cursor||typeof path!=='string')throw Error('文档索引异常')
          cursor=id
          if(id===book)continue
          const parts=path.slice(1,-3).split('/')
          const parent=parts.at(-2)||book
          if(matched.has(id))throw Error('移动索引中有重复文档')
          const where=expected.get(id)
          if(!where&&!groups.has(parent)&&!parts.some(k=>plan.roots.includes(k))&&!(onlyBook&&touches.has(id)))continue
          if(onlyBook&&touches.has(id)&&!where&&!groups.has(parent)){
            const live=idx.location(get(id))
            if(live.book===book&&live.path===path){matched.add(id);continue}
          }
          // A previous drop can move a sibling OUT of this operation's
          // groups. SQL still lists it here, but expected no longer does.
          // Never infer a destination from history: find the visible row
          // in the new tree and independently check its live path and attrs.
          if(!where||where.path!==path||where.book!==book){
            const live=where||(get(id)&&idx.location(get(id)))
            const known=matchesOldPath(hints,id,{book,path},live,Date.now())&&(!onlyBook||live.book===book)
            if(!where&&(!known||live.book!==book))throw Error('有隐藏项或重复文档，请刷新后核对')
            if(!known)
              throw staleIndex('路径尚未同步，请刷新后核对')
            lagged.add(id)
            touches.add(id)
          }
          matched.add(id)
          expected.delete(id)
        }
      }
    }
    if(onlyBook&&plan.ids.some(id=>!matched.has(id)))throw staleIndex('索引缺少文档')
    if(expected.size)throw staleIndex('目录与索引不一致，请稍后核对')
    // In SiYuan 3.9 an absent subdocument rule means "use parent".
    // Only attest that edge from the live attributes of an identified document.
    const inherits=new Set()
    const docs=[...touches].filter(id=>get(id).kind!=='book')
    for(let i=0;i<docs.length;i+=5){
      guard()
      await Promise.all(docs.slice(i,i+5).map(async id=>{
        const row=get(id),loc=idx.location(row)
        const [where,attrs]=await Promise.all([request('/api/filetree/getPathByID',{id}),request('/api/attr/getBlockAttrs',{id})])
        if(where?.notebook!==loc.book||where.path!==loc.path||!attrs||Array.isArray(attrs)||attrs['custom-hidden']==='true'||
          (lagged.has(id)&&(attrs.id!==id||attrs.title!==row.title))||
          (attrs.id&&attrs.id!==id)||(attrs.title&&attrs.title!==row.title)||
          !matches({...row,path:loc.path},attrs))throw Error('文档位置、名称或标记已改变')
        if(attrs.id===id&&attrs.title===row.title&&!Object.hasOwn(attrs,'custom-sy-subdoc-sort-mode'))
          inherits.add(id)
      }))
    }
    if(plan.kind==='note')await checkPinnedNotes([...(onlyBook?plan.ids.slice(0,1):plan.ids),...plan.steps.map(step=>step.targetId)],get,signal)
    for(const id of plan.parents){
      guard()
      const row=get(id),book=idx.location(row).book
      const list=await children(book,row.kind==='book'?'':id,signal,modes)
      const current=idx.children(id)
      if(!Number.isInteger(modes[id])||list.length!==current.length||list.some((r,i)=>
        current[i].id!==r.id||r.title!==current[i].title||r.sortMode!==current[i].sortMode))
        throw Error('移动期间目录或排序方式已变化')
    }
    guard()
    return {rows,modes,inherits}
  }
  return {readChildren:children,readTree,readPins,readSortScope,readMoveScope,structureChanged,checkTargets,async openDocument(id,action){await openById(id,action)}}
}

// Paragraph index notifications do not contain sibling order. After an
// uncertain write only the real document tree can lift the write block.
async function readNavigation(host,lastRows,force,blocked,signal){
  if(!force&&!blocked&&lastRows&&!await host.structureChanged(lastRows,signal))return lastRows
  try{return await host.readTree(undefined,signal,undefined,false,!blocked)}
  catch(error){
    if(signal.aborted||!error.message.includes('变动'))throw error
    return host.readTree(undefined,signal,undefined,false,!blocked)
  }
}

// Never replace a good snapshot with a late response or a partial tree.
// Rendering a fresh tree is safe even if the prior operation cannot be
// certified. Only proof scoped to the exact failure can release the queue.
async function readRecovery(host,ticket,signal){
  signal.throwIfAborted()
  if(ticket.kind==='hierarchy'){
    try{
      const scope=await host.readMoveScope(ticket.plan,()=>signal.throwIfAborted())
      signal.throwIfAborted()
      return {rows:scope.rows,verified:true}
    }catch{
      signal.throwIfAborted()
    }
  }
  const rows=await readNavigation(host,null,true,true,signal)
  signal.throwIfAborted()
  return {rows,verified:ticket.kind==='sort'}
}

function latestReads(update,onError){
  let active,stopped=false
  return {
    async run(read){
      if(stopped)return
      active?.abort()
      const task=active=new AbortController()
      // fetchSyncPost cannot cancel a pending host request. Release the
      // refresh loop on abort, while ignoring any late response or error.
      const {signal}=task
      const cancelled=new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))
      try{
        const result=await Promise.race([read(signal),cancelled])
        if(!signal.aborted)update(result)
      }catch(error){
        if(!signal.aborted)onError(error)
      }finally{
        if(active===task)active=null
      }
    },
    cancel(){active?.abort()},
    stop(){stopped=true;active?.abort()}
  }
}

function serialOpener(openDocument,onError){
  let next,opening,busy=false,stopped=false
  return {
    async open(id,afterOpen,action){
      if(stopped)return
      next={id,afterOpen,action}
      if(busy)return
      busy=true
      try{
        while(next&&!stopped){
          const request=next
          opening=request.id
          next=null
          try{
            await openDocument(opening,request.action)
            if(!stopped&&!next)request.afterOpen?.()
          }
          catch(error){if(!stopped&&!next)onError(error)}
          finally{opening=null}
        }
      }finally{busy=false}
    },
    cancelPending(){next=null;return opening},
    stop(){stopped=true;next=null}
  }
}

// Document metadata can change without a structural change or rename.
const metadataSorts=new Set([2,3,7,8,11,12,13,14])
function treeMetadataChanged({cmd,data},find,dynamicBook){
  const fields=['title','icon','custom-hidden',folderKey]
  if(cmd==='reloadDocInfo'&&data){
    const row=find?.(data.rootID)
    // Dynamic groups may change order even when the document title stays put.
    if(metadataSorts.has(row?.sortMode)||dynamicBook?.(data.box))return true
    if(Object.hasOwn(data,'name')&&data.name!==row?.title)return true
    return fields.some(key=>Object.hasOwn(data,key)&&
      (key==='icon'?(data.icon||'')!==row?.icon:key!=='title'||data.title!==row?.title))
  }
  if(cmd!=='transactions'||!Array.isArray(data))return false
  return data.some(transaction=>Array.isArray(transaction?.doOperations)&&transaction.doOperations.some(op=>{
    if(!op?.id||op.rootID&&op.id!==op.rootID)return false
    if(op.action==='updateAttrs')return fields.some(key=>op.data?.old?.[key]!==op.data?.new?.[key])
    if(op.action!=='setAttrs')return false
    let attrs=op.data
    if(typeof attrs==='string'){try{attrs=JSON.parse(attrs)}catch{return false}}
    return fields.some(key=>Object.hasOwn(attrs||{},key))
  }))
}
// SiYuan emits one removeDoc signal per successfully removed item.
// A cancelled dialog has no such signal. Never infer success from a timer.
function removalAudit(bus,request,report,watch,onReconciled){
  const pending=new Set()
  let disposed=false
  function clear(batch){
    batch.turn.abort()
    batch.life.abort()
    clearTimeout(batch.expire)
    clearTimeout(batch.check)
    pending.delete(batch)
  }
  function schedule(batch,delay=1100){
    if(batch.checking)return
    clearTimeout(batch.check)
    batch.check=setTimeout(()=>{batch.checking=true;verify(batch)},delay)
  }
  async function verify(batch){
    const remaining=[],groups=new Map(),gone=new Set()
    const {readChildren}=createHost(request)
    // Resolve parents before descendants even when the child was selected first.
    const ordered=[...batch.rows.values()].sort((a,b)=>a.path.length-b.path.length)
    for(const {id} of ordered){
      if(disposed||!pending.has(batch))return
      const row=batch.rows.get(id)
      if(!row)continue
      let where,missing=false,status='未确认'
      try{where=await request('/api/filetree/getPathByID',{id})}
      catch(error){missing=error?.missingTree===true}
      if(where?.notebook===row.book&&where?.path===row.path)status='仍在原处'
      else if(missing&&pending.has(batch)&&batch.rows.has(id)){
        // Missing path replies alone cannot prove removal. Cross-check the
        // original sibling list once per parent, including the last page.
        const parts=row.path.split('/')
        if(parts.slice(1,-1).some(key=>gone.has(row.book+'/'+key)))continue
        const parent=parts.at(-2)
        const key=row.book+'/'+parent
        if(!groups.has(key)){
          let ids
          try{
            const files=await readChildren(row.book,parent,batch.life.signal)
            const unique=new Set(files.map(file=>file.id))
            if(unique.size===files.length)ids=unique
          }catch{/* Leave ambiguous results visible. */}
          groups.set(key,ids)
        }
        const ids=groups.get(key)
        if(ids&&!ids.has(id)){gone.add(row.book+'/'+id);continue}
      }
      if(batch.rows.has(id))remaining.push({id,status,text:row.title+' · '+id+' '+status})
    }
    if(!disposed&&pending.has(batch)){
      const visible=remaining.filter(item=>batch.rows.has(item.id))
      const unchanged=visible.length===batch.count&&visible.every(item=>item.status==='仍在原处')
      // The host may still be processing the original request. If nothing
      // has changed yet, allow a second read, never a second deletion.
      if(unchanged&&!batch.rechecked){
        batch.rechecked=true
        batch.checking=false
        schedule(batch,2200)
        return
      }
      clear(batch)
      const prefix=unchanged?'批量删除可能仍在进行，请稍后刷新核对。':'请刷新核对批量删除结果。'
      if(visible.length)report(prefix+visible.map(item=>item.text).join('，'))
      else onReconciled?.()
    }
  }
  function ws({detail}){
    if(!['removeDoc','removeDocs'].includes(detail?.cmd)||!Array.isArray(detail.data?.ids))return
    for(const batch of pending){
      if(watch&&!batch.started)continue
      let changed=false
      for(const id of detail.data.ids){
        const item=batch.rows.get(id)
        if(!item)continue
        changed=true
        batch.started=true
        batch.rows.delete(id)
        // A removed ancestor covers its whole subtree.
        for(const row of batch.rows.values())if(row.book===item.book&&row.path.startsWith(item.path.slice(0,-3)+'/'))batch.rows.delete(row.id)
      }
      if(!batch.rows.size)clear(batch)
      else if(changed)schedule(batch)
    }
  }
  function cancelWaiting(){
    for(const batch of pending)if(!batch.started&&!batch.dialog?.preparing?.())clear(batch)
  }
  function cancelKey(event){if(event.key==='Escape')cancelWaiting()}
  function cancelButton(event){
    if(event.target?.closest?.('.b3-dialog__close,.b3-dialog__action .b3-button--cancel'))cancelWaiting()
  }
  const doc=globalThis.document
  doc?.addEventListener('keydown',cancelKey,true)
  doc?.addEventListener('click',cancelButton,true)
  bus.on('ws-main',ws)
  return {
    cancelWaiting,
    begin(rows){
      if(disposed||rows.length<2)return
      const batch={rows:new Map(rows.map(row=>[row.id,row])),turn:new AbortController(),life:new AbortController()}
      batch.count=batch.rows.size
      // Native dialogs contain only a count. Two reference checks may
      // finish out of order, so we cannot attribute either dialog by ID.
      for(const other of pending){
        if(!other.started&&other.dialog?.preparing?.()&&other.count===batch.count)
          other.ambiguous=batch.ambiguous=true
      }
      pending.add(batch)
      function expire(){
        if(!batch.started&&batch.dialog?.panel?.isConnected){
          batch.expire=setTimeout(expire,120000)
          return
        }
        clear(batch)
        if(batch.started&&!disposed)report('批量删除结果未确认，请刷新核对。')
      }
      batch.expire=setTimeout(expire,120000)
      batch.dialog=watch?.(rows,()=>{
        if(batch.turn.signal.aborted)return
        if(batch.ambiguous){
          clear(batch)
          report('多个批量删除请求同时等待确认，请刷新核对各自的结果。')
          return
        }
        batch.started=true
        batch.turn.abort()
        clearTimeout(batch.expire)
        batch.expire=setTimeout(expire,120000)
        schedule(batch)
      },()=>{if(!batch.started)clear(batch)},batch.turn.signal)
    },
    dispose(){
      disposed=true
      doc?.removeEventListener('keydown',cancelKey,true)
      doc?.removeEventListener('click',cancelButton,true)
      bus.off('ws-main',ws)
      for(const item of pending)clear(item)
    }
  }
}
// SiYuan 3.9.1 sends pin changes to its file tree, outside ws-main.
// Only observe the host's socket. Read the authoritative list via getPinnedDocs.
function watchFilePins(current,changed){
  let socket,retry
  function opened(){
    if(socket===current())changed()
  }
  function message({data}){
    if(typeof data!=='string'||!data.includes('pinnedDocsChanged')||socket!==current())return
    let detail
    try{detail=JSON.parse(data)}catch{return}
    if(detail?.cmd==='pinnedDocsChanged')changed()
  }
  function detach(){
    clearTimeout(retry)
    socket?.removeEventListener('message',message)
    socket?.removeEventListener('open',opened)
    socket?.removeEventListener('close',closed)
    socket=undefined
  }
  function closed(){
    detach()
    // The file tree reconnects independently of ws-main.
    retry=setTimeout(sync,1000)
  }
  function sync(reading=false){
    const next=current()
    if(next===socket)return
    detach()
    if(typeof next?.addEventListener!=='function'||typeof next.removeEventListener!=='function')return
    if(next.readyState>1){retry=setTimeout(sync,1000);return}
    socket=next
    socket.addEventListener('message',message)
    socket.addEventListener('open',opened)
    socket.addEventListener('close',closed)
    if(!reading&&socket.readyState===1)changed()
  }
  sync(true)
  return {sync,detach}
}
function bindChanges(bus,refresh,coveredSort=()=>false,{refreshPins=refresh,pinSocket,doc,menu,find,followNative,dynamicBook}={}){
  const changes=new Set(['create','createdailynote','heading2doc','li2doc','notebookIconChanged','boxDocFeatureChanged','rename','removeDoc','removeDocs','moveDoc','moveDocs',
    'move','reloadFiletree','createnotebook','renamenotebook','reloadNotebookInfo','mount','closeBox',
    'removeBox','syncMergeResult','filetreeSortChanged','docSortModeChanged','notebookSortChanged','docsImported'])
  let timer,indexTimer,sortTimer,pinTimer,pinLate
  const urgent=new Set(['removeDoc','removeDocs','filetreeSortChanged','docSortModeChanged','notebookSortChanged'])
  let fast=false
  const schedule=(now=false)=>{
    if(fast)return
    fast=now
    clearTimeout(timer)
    clearTimeout(indexTimer)
    timer=setTimeout(()=>{fast=false;timer=undefined;refresh()},now?24:400)
  }
  const onChange=()=>schedule()
  const pinChanged=()=>{
    clearTimeout(pinTimer)
    pinTimer=setTimeout(refreshPins,60)
  }
  const pins=pinSocket&&watchFilePins(pinSocket,pinChanged)
  function ws({detail}){
    if(detail?.cmd==='backgroundtask'||detail?.cmd==='reloadFiletree')pins?.sync()
    if(detail?.cmd==='filetreeSortChanged'&&coveredSort(detail.data))return
    if(detail?.cmd==='pinnedDocsChanged')return pinChanged()
    if(changes.has(detail?.cmd)||treeMetadataChanged(detail||{},find,dynamicBook))schedule(urgent.has(detail?.cmd))
    else if(detail?.cmd==='databaseIndexCommit'&&!timer){
      clearTimeout(indexTimer)
      indexTimer=setTimeout(()=>refresh(true),1800)
    }
  }
  // Same-window sort commands can refresh the built-in tree directly.
  // Observe in capture phase: the host stops propagation and removes the menu.
  function menuClick(event){
    const target=event.target
    const popup=menu?.()
    if(!target?.closest||!popup?.contains(target))return
    if(target.closest('button[data-id="pinDoc"],button[data-id="unpinDoc"]')){
      clearTimeout(pinTimer)
      clearTimeout(pinLate)
      pinTimer=setTimeout(refreshPins,180)
      pinLate=setTimeout(refreshPins,1250)
    }
    if(target.closest('button[data-two-nav-native-sort]')||target.closest('[data-id="sort"] > .b3-menu__submenu button[data-id]')){
      schedule(true)
      // Toolbar commands validate their source at the button before changing
      // preferences. Redrawing in document capture would invalidate that check.
      if(!target.closest('button[data-two-nav-native-sort],[data-two-nav-sort-owner]')&&['docTreeMore','docTreePanelMore'].includes(popup.dataset?.name))followNative?.()
      // Native changes in this window can complete after the first read,
      // without a WebSocket echo. Coalesce one late read, never replay a write.
      clearTimeout(sortTimer)
      sortTimer=setTimeout(()=>refresh(),2400)
    }
  }
  doc?.addEventListener('click',menuClick,true)
  const listeners=[['ws-main',ws],['opened-notebook',onChange],['closed-notebook',onChange],['sync-end',onChange]]
  listeners.forEach(([key,fn])=>bus.on(key,fn))
  const stop=()=>{
    pins?.detach()
    doc?.removeEventListener('click',menuClick,true)
    clearTimeout(timer);clearTimeout(indexTimer);clearTimeout(sortTimer);clearTimeout(pinTimer);clearTimeout(pinLate)
    listeners.forEach(([key,fn])=>bus.off(key,fn))
  }
  // An immediate verified read covers prior notifications, not subsequent ones.
  // Keep the menu's late read in case its write hasn't finished yet.
  stop.readingPins=verified=>{
    if(verified)clearTimeout(pinTimer)
    pins?.sync(true)
  }
  return stop
}
// Editor events can belong to a background tab. Treat them as signals only.
function bindLocator(bus,{editor,enabled,ready,reveal,notify,focusRoot,
  followOpenedFile=()=>true,
  frame=requestAnimationFrame,cancel=cancelAnimationFrame}){
  let stopped=false,ticket=null,last,ignore,waitingForEditor
  // The dock can hold focus. SiYuan's non-strict lookup then resolves the
  // most recently active visible editor tab without moving the caret.
  const current=()=>editor(false)?.protyle?.block?.rootID
  function cancelFrame(){
    if(ticket!==null)cancel(ticket)
    ticket=null
  }
  // Restoring the current editor is not a tab switch. If the editor is late,
  // only treat it as startup while the user has not started navigating.
  function restored(untouched,mark){
    if(stopped)return
    const id=current()
    if(id){
      last=id
      mark(id)
    }else waitingForEditor={untouched,mark}
  }
  function manual(){
    if(stopped)return
    cancelFrame()
    waitingForEditor=ignore=null
    const id=current()
    if(!id){notify('请先打开一篇笔记。');return}
    if(reveal(id,false))last=id
    else notify('当前文档不在双栏目录中，请检查笔记本是否打开或刷新目录。')
  }
  function sync(){
    if(stopped||ticket!==null||!ready()||!enabled())return
    ticket=frame(()=>{
      ticket=null
      if(stopped||!ready()||!enabled())return
      const id=current()
      if(!id)return
      if(waitingForEditor){
        const startup=waitingForEditor
        waitingForEditor=null
        if(startup.untouched()){
          last=id
          startup.mark(id)
          return
        }
      }
      if(id===last)return
      // An in-flight openTab cannot be cancelled by choosing a notebook.
      // Discard only that late activation, never subsequent tab switches.
      const echo=ignore
      ignore=null
      if(id===echo?.id&&Date.now()<echo.until){last=id;return}
      // Remember switches while following is off, so switching back after
      // re-enabling it isn't mistaken for a repeat focus on the same note.
      if(!followOpenedFile()){last=id;return}
      // If the tree is still catching up, retry only on the next host signal.
      if(reveal(id,true))last=id
    })
  }
  // Focusing another split may leave both editor tabs open without a switch event.
  const events=['switch-protyle','loaded-protyle-static','click-editorcontent']
  for(const event of events)bus.on(event,sync)
  // A split title can receive focus without either editor bus notification.
  // At focusin the previous editor may still own the selection; sync reads next frame.
  function focus(e){
    if(e.target?.closest?.('.protyle'))sync()
  }
  focusRoot?.addEventListener('focusin',focus,true)
  // Explicit navigation and post-create selection take priority over late notifications.
  function keepSelection(opening){
    cancelFrame()
    waitingForEditor=null
    last=current()
    ignore=opening&&opening!==last?{id:opening,until:Date.now()+5000}:null
  }
  return {manual,sync,keepSelection,restored,reset(){cancelFrame();waitingForEditor=last=ignore=null;sync()},dispose(){
    stopped=true
    waitingForEditor=null
    cancelFrame()
    focusRoot?.removeEventListener('focusin',focus,true)
    for(const event of events)bus.off(event,sync)
  }}
}
module.exports={metadataSorts,removalAudit,createHost,readNavigation,readRecovery,latestReads,serialOpener,bindChanges,bindLocator,treeMetadataChanged}
