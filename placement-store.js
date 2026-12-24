const {readPlacement,verifyFolderAttrs,projectPlacement}=require('./document-tree')
const {planDepth,planBranch,includeDescendants}=require('./placement-plan')
const {moveIndex}=require('./moves')
const group='placements'
const stale='文档或分栏已变化，请刷新后重新选择'
const valid=id=>typeof id==='string'&&/^\d{14}-[a-z0-9]{7}$/.test(id)

// The native tree has the authoritative order. Its visible rows may omit
// hidden documents, so check the affected scope against the path index too.
async function verifyScope(request,rows,plan,guard,wholeBooks=[],recursive=false,created,{branch,proof}={}){
  const whole=new Set(wholeBooks),books=new Set(whole),expected=new Map()
  if(proof){
    for(const item of proof){
      if(!plan.has(item.id))continue
      books.add(item.book)
      expected.set(item.id,item)
    }
    if(expected.size!==plan.size)throw Error(stale)
  }else{
    const index=moveIndex(rows)
    for(const id of plan.keys()){
      const loc=index.location(index.byId.get(id))
      books.add(loc.book)
      expected.set(id,loc)
    }
  }
  // Include hidden descendants even when the native tree shows a leaf.
  // Constrain the SQL scan only for an explicitly scoped, validated document.
  const filter=recursive&&valid(branch)&&plan.has(branch)&&!wholeBooks.length
    ?" AND (id='"+branch+"' OR instr(path,'/"+branch+"/')>0)":''
  for(const book of books){
    if(!valid(book))throw Error('笔记本 ID 异常')
    let cursor=''
    for(;;){
      guard()
      const stmt="SELECT id,path FROM blocks WHERE type='d' AND box='"+book+"'"+filter+" AND id > '"+cursor+"' ORDER BY id LIMIT 512"
      const docs=await request('/api/query/sql',{stmt})
      if(docs==null)break
      if(!Array.isArray(docs))throw Error('未能核对目录索引')
      if(!docs.length)break
      for(const {id,path} of docs){
        if(!valid(id)||id<=cursor||typeof path!=='string')throw Error('目录索引异常')
        cursor=id
        if(id===book)continue
        const loc=expected.get(id)
        if(loc){
          if(loc.book!==book||loc.path!==path)throw Error(stale)
          expected.delete(id)
        }else if(whole.has(book)||recursive&&path.slice(1,-3).split('/').some(part=>plan.has(part))){
          throw Error('目录包含未显示的文档或索引尚未更新，请核对后重试')
        }
      }
    }
  }
  guard()
  // A committed new document can appear in the live tree before its SQL row.
  // Only a missing entry qualifies. A conflicting path or a failed read still stops the operation.
  if(created&&!recursive&&!wholeBooks.length&&plan.size===1&&plan.get(created.id)==='folder'&&expected.has(created.id)){
    await created.verify()
    guard()
    return
  }
  if(expected.size)throw Error('索引未同步，请刷新后重试')
}

function createPlacementStore(db,request,notify=()=>{}){
  let cached,folders,initializing,reported=false
  function snapshot(){
    if(!db.ok(group))throw Error('未能核实分栏配置，已保护原数据')
    return db.get(group)
  }
  function ready(book){return snapshot().layout?.books.includes(book)===true}
  function ids(){
    const layout=snapshot().layout
    if(layout!==cached||!folders){
      cached=layout
      folders=new Set(layout?.folders)
    }
    return folders
  }
  function kindFor(id,path){
    const set=ids()
    return set.has(id)&&(!path||path.slice(1,-3).split('/').every(k=>set.has(k)))?'folder':'note'
  }
  function project(rows,provisional){
    const set=provisional??ids()
    for(const r of rows){
      if(r.kind==='book'){
        if(!provisional&&!ready(r.id))throw Error('尚未完成笔记本分栏，请刷新')
        continue
      }
      r.placement=set.has(r.id)?'folder':'note'
    }
    projectPlacement(rows,0,true)
    if(!reported&&rows.some(r=>r.placement==='folder'&&r.kind==='note')){
      reported=true
      notify('部分目录的父文档在笔记栏，已按原层级暂显在笔记栏，未修改保存的名单。')
    }
    return rows
  }
  async function savePlan(plan,base,origin,books=[]){
    if(!db.editable(origin))throw Error('只读或会话已变化')
    if(JSON.stringify(snapshot().layout)!==JSON.stringify(base.layout))throw Error(stale)
    const out=new Set(base.layout?.folders),initialized=new Set(base.layout?.books)
    for(const book of books)initialized.add(book)
    for(const [id,kind] of plan){
      if(kind==='folder')out.add(id)
      else if(kind==='note')out.delete(id)
      else throw Error('分栏目标异常')
    }
    const layout={books:[...initialized].sort(),folders:[...out].sort()}
    if(JSON.stringify(base.layout)===JSON.stringify(layout))return
    const ok=await db.save(group,{layout},base)
    if(!ok||!db.editable(origin)||JSON.stringify(snapshot().layout)!==JSON.stringify(layout))
      throw Error('保存结果待核对，请刷新后重选')
  }
  async function initialize(rows,signal,origin,previewOnly,browse=false){
    const base=snapshot(),books=rows.filter(r=>r.kind==='book'&&!ready(r.id)).map(r=>r.id)
    if(!books.length)return
    // A live read-only session can still browse previously initialized books.
    // Never reuse a partial tree for confirmation, recovery or a stale session.
    if(browse&&!previewOnly&&(!db.editable(origin)||!db.ok('settings'))&&db.valid(origin)){
      signal?.throwIfAborted()
      const pending=new Set(books)
      const names=rows.filter(r=>r.kind==='book'&&pending.has(r.id)).map(r=>'「'+r.title+'」')
      const reason=db.ok('settings')?'当前只读':'未核实原目录层级'
      const message=reason+'，以下笔记本暂未初始化，请核对后刷新。'+names.join('、')
      if(!rows.some(r=>r.kind==='book'&&!pending.has(r.id)))throw Error(message)
      notify(message)
      return pending
    }
    if(!db.ok('settings'))throw Error('未核实原目录层级，暂不初始化')
    const limit=db.get('settings').depth??2
    const guard=()=>{
      signal?.throwIfAborted()
      if(!db.editable(origin)||!db.ok('settings')||(db.get('settings').depth??2)!==limit)
        throw Error('只读、设置或会话已变化，未完成分栏初始化')
    }
    guard()
    const groups=new Map(books.map(id=>[id,[]]))
    let current
    for(const r of rows){
      if(r.kind==='book')current=groups.get(r.id)
      if(current)current.push({...r})
    }
    // Only browsing can omit a whole unavailable notebook. Never accept a
    // partial notebook in an import, confirmation, move or recovery proof.
    const initial=[],verified=[],unavailable=new Map()
    for(const [book,items] of groups){
      try{
        // The native batch endpoint returns attributes keyed by document ID.
        // A missing response is not evidence that a document was unmarked.
        const accept=(row,value)=>{
          const attrs=verifyFolderAttrs(value,row.id)
          // SiYuan can return a successful empty map for an unavailable tree.
          if(attrs.id!==row.id)throw Error('未能读取属性，无法核实原分栏')
          if(attrs['custom-hidden']==='true'||attrs.title&&attrs.title!==row.title)throw Error(stale)
          row.placement=readPlacement(attrs)
        }
        for(let i=1;i<items.length;i+=64){
          guard()
          const batch=items.slice(i,i+64)
          let missing=batch
          if(batch.length>1){
            const result=await request('/api/attr/batchGetBlockAttrs',{ids:batch.map(r=>r.id)})
            guard()
            if(!result||typeof result!=='object'||Array.isArray(result))throw Error('未能核实原目录属性')
            missing=[]
            for(const row of batch){
              const value=result[row.id]
              const empty=value&&value.id===undefined&&typeof value==='object'&&!Array.isArray(value)&&!Object.keys(value).length
              if(!Object.hasOwn(result,row.id)||empty)missing.push(row)
              else accept(row,value)
            }
          }
          for(let j=0;j<missing.length;j+=6){
            guard()
            await Promise.all(missing.slice(j,j+6).map(async row=>
              accept(row,await request('/api/attr/getBlockAttrs',{id:row.id}))))
          }
        }
        const documents=new Map(items.slice(1).map(r=>[r.id,true]))
        await verifyScope(request,items,documents,guard,[book])
        verified.push(book)
        for(const row of items)initial.push(row)
      }catch(error){
        guard()
        if(!browse||previewOnly)throw error
        unavailable.set(book,'「'+items[0].title+'」'+error.message)
      }
    }
    if(unavailable.size&&!rows.some(r=>r.kind==='book'&&!unavailable.has(r.id)))
      throw Error([...unavailable.values()][0])
    const plan=new Map(),set=new Set(ids()),parents=new Set(verified)
    let conflict=false
    for(const row of projectPlacement(initial,limit)){
      if(row.kind==='book')continue
      // Preserve the old attributes as-is. Don't activate a skipped level
      // during import, or it would resurface on an unrelated parent change.
      const wanted=row.kind==='folder'||set.has(row.id)
      if(wanted&&parents.has(row.parentId)){
        parents.add(row.id)
        set.add(row.id)
        plan.set(row.id,'folder')
      }else{
        if(wanted)conflict=true
        plan.set(row.id,set.has(row.id)?'folder':'note')
      }
    }
    guard()
    if(previewOnly)return set
    if(verified.length)await savePlan(plan,base,origin,verified)
    if(unavailable.size)notify('以下笔记本暂不可用，未初始化，请核对后刷新。'+[...unavailable.values()].join('、'))
    if(conflict)notify('旧目录中有上级在笔记栏的子项，已按原层级显示在笔记栏，原文档标记保留。')
    return unavailable
  }
  async function prepare(rows,signal,origin,previewOnly=false,browse=false){
    if(initializing)await initializing
    signal?.throwIfAborted()
    if(rows.some(r=>r.kind==='book'&&!ready(r.id))){
      if(previewOnly)return project(rows,await initialize(rows,signal,origin,true))
      const pending=initializing=initialize(rows,signal,origin,false,browse)
      let unavailable
      try{unavailable=await pending}finally{if(initializing===pending)initializing=null}
      if(unavailable?.size){
        let omit=false
        rows=rows.filter(r=>{
          if(r.kind==='book')omit=unavailable.has(r.id)
          return !omit
        })
      }
    }
    signal?.throwIfAborted()
    return project(rows)
  }
  return {snapshot,ready,kindFor,project,prepare,savePlan,token:db.token}
}

// Closed notebooks have no live tree or SQL index. List only native document
// names and child directories, without opening notebooks or reading content.
async function closedRows(request,book,store,guard){
  const rows=[{id:book.id,title:book.name,kind:'book',closed:true}]
  const queue=[{path:'/data/'+book.id,parentId:book.id}]
  for(let i=0;i<queue.length;i++){
    guard()
    const {path,parentId}=queue[i]
    const files=await request('/api/file/readDir',{path})
    guard()
    if(!Array.isArray(files))throw Error('无法读取已关闭的笔记本')
    const docs=new Set(),dirs=new Set()
    for(const entry of files){
      const name=entry?.name
      if(typeof name!=='string')throw Error('目录信息异常')
      const doc=name.endsWith('.sy'),id=doc?name.slice(0,-3):name
      if(!doc&&!valid(id))continue
      const found=doc?docs:dirs
      if(!valid(id)||entry.isSymlink||typeof entry.isDir!=='boolean'||entry.isDir===doc||found.has(id))throw Error('无法核对已关闭笔记本的文档层级')
      found.add(id)
    }
    // Exclude only the notebook's own page, after validating the directory entries.
    if(i===0)docs.delete(book.id)
    for(const id of dirs)if(!docs.has(id))throw Error('缺少父文档，请核对笔记本后再整理')
    for(const id of [...docs].sort()){
      rows.push({id,parentId,title:id,kind:store.kindFor(id),closed:true})
      if(dirs.has(id))queue.push({path:path+'/'+id,parentId:id})
    }
  }
  return rows
}

// Only explicit organization reads the whole workspace. Ordinary navigation
// and manual switches keep their existing scope.
async function allRows(store,load,request,guard){
  guard()
  const {notebooks}=await request('/api/notebook/lsNotebooks',{})
  guard()
  if(!Array.isArray(notebooks)||notebooks.some(b=>!valid(b?.id))||
     new Set(notebooks.map(b=>b.id)).size!==notebooks.length)throw Error('笔记本列表异常')
  if(!notebooks.length)throw Error('当前没有笔记本')
  const rows=[...await load(undefined,{throwIfAborted:guard},undefined,true)]
  guard()
  const open=new Set(rows.filter(r=>r.kind==='book').map(r=>r.id))
  const expected=notebooks.filter(b=>!b.closed)
  if(open.size!==expected.length||expected.some(b=>!open.has(b.id)))throw Error(stale)
  for(const book of notebooks.filter(b=>b.closed)){
    try{
      for(const row of await closedRows(request,book,store,guard))rows.push(row)
    }catch(error){throw Error('无法核对「'+book.name+'」。'+error.message)}
  }
  return rows
}

// Bind confirmation to the exact IDs, paths, titles and source panes.
// Do not require unrelated rows or the viewport to stay unchanged.
function proposal(rows,options,base,origin){
  const {limit,roots,target}=options,index=moveIndex(rows)
  const plan=roots?planBranch(rows,roots,target,index):planDepth(rows,limit,index)
  const books=roots?[]:rows.filter(r=>r.kind==='book').map(r=>[r.id,!!r.closed])
  // Keep user-facing counts limited to the selection. Reassert the actual
  // pane of every unselected descendant so dormant folder IDs cannot revive.
  const scope=roots&&target==='folder'&&!options.creating?includeDescendants(index,new Map(plan)):plan
  const proof=[]
  for(const [key,kind] of scope){
    const row=index.byId.get(key),loc=index.location(row)
    proof.push({id:key,book:loc.book,path:loc.path,label:loc.label,from:row.kind,to:kind})
  }
  return {books,options,plan,scope,base,origin,proof}
}
function placementActions(store,load,request,canWrite){
  function preview(rows,options,origin=store.token(),base=store.snapshot()){
    return proposal(rows,options,base,origin)
  }
  async function commit(input,alive,created){
    const {origin,options,base,scope:plan}=input
    const branch=!created&&options.roots?.length===1?options.roots[0]:undefined
    function guard(){
      if(!alive()||!canWrite(origin))throw Error('会话或权限已变化，请重新选择')
    }
    const check=async after=>{
      guard()
      const rows=options.roots?await load(options.book,{throwIfAborted:guard},undefined,true,false,branch):
        await allRows(store,load,request,guard)
      guard()
      const current=proposal(rows,options,base,origin)
      if(JSON.stringify(input.books)!==JSON.stringify(current.books)||current.proof.length!==input.proof.length)
        throw Error(stale)
      for(let i=0;i<input.proof.length;i++){
        const prior=input.proof[i],now=current.proof[i]
        if(now.id!==prior.id||now.book!==prior.book||now.path!==prior.path||now.to!==prior.to||
           now.from!==(after?prior.to:prior.from)||(!after&&now.label!==prior.label))throw Error(stale)
      }
      const openBooks=input.books.filter(([,closed])=>!closed).map(([id])=>id)
      const visible=input.books.some(([,closed])=>closed)?
        new Map(rows.filter(r=>!r.closed&&plan.has(r.id)).map(r=>[r.id,plan.get(r.id)])):plan
      await verifyScope(request,rows,visible,guard,openBooks,!!options.roots&&!created,created,{branch,proof:current.proof})
      guard()
    }
    await check(false)
    await store.savePlan(plan,base,origin,input.books.map(([id])=>id))
    try{await check(true)}catch(error){throw Error('已提交，结果待核对。'+error.message)}
    return input
  }
  async function arrange(limit,base,origin,alive){
    if(!Number.isSafeInteger(limit)||limit<0)throw Error('请输入非负整数层级')
    function guard(){
      if(!alive()||!canWrite(origin))throw Error('会话或权限已变化，请重新整理')
    }
    const rows=await allRows(store,load,request,guard)
    guard()
    const input=proposal(rows,{limit},base,origin)
    await commit(input,alive)
    return input.books.length
  }
  return {preview,commit,arrange}
}
module.exports={createPlacementStore,placementActions,proposal,verifyScope}
