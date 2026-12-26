// Only native page tabs and editor gutters enter this listener. Navigator's
// internal gestures remain pointer events, including drags returning from text.
const {moveIndex}=require('./moves')
const {dropZone,planHierarchy}=require('./hierarchy')
const TAB='application/siyuan-document-tab',GUTTER='application/siyuan-gutter'
const valid=id=>typeof id==='string'&&/^\d{14}-[0-9a-z]{7}$/.test(id)
function incomingType(types,workspace){
  const candidates=Array.from(types||[]).filter(t=>t===TAB||t.startsWith(GUTTER))
  if(candidates.length!==1)return null
  const mime=candidates[0]
  if(mime===TAB)return {kind:'tab',mime}
  const [type,,items,path]=mime.slice(GUTTER.length).split('\u200b')
  const kind=type==='nodeheading'?'heading':type==='nodelistitem'?'list':null
  if(!kind||path&&path!==workspace?.toLowerCase())return null
  // The native tree converts the first dragged heading/list item, with
  // its nested contents. Other selected nodes are not separate conversions.
  const ids=items?.split(',')
  if(!ids?.length||!ids.every(valid))return null
  return {kind,id:ids[0],mime}
}
function permittedBooks(books,from,to){
  const src=books?.find(b=>b.id===from),dst=books?.find(b=>b.id===to)
  return !!src&&!!dst&&!src.closed&&!dst.closed&&(from===to||!src.encrypted&&!dst.encrypted)
}
function blockDestination(index,targetId,position){
  const row=index.byId.get(targetId)
  const {book,path}=index.location(row)
  if(position==='inside')return {targetNoteBook:book,targetPath:path}
  if(row.kind==='book'||!['before','after'].includes(position))throw Error('此处不能插入文档。')
  const siblings=index.children(row.parentId)
  const at=siblings.findIndex(item=>item.id===targetId)
  if(at<0)throw Error('目标位置已变化。')
  const previous=position==='before'?siblings[at-1]:row
  return previous?{targetNoteBook:book,previousPath:index.location(previous).path}:
    {targetNoteBook:book,targetPath:index.location(index.byId.get(row.parentId)).path,toTop:true}
}
async function convertBlock({request,children,books,check},source,index,targetId,position){
  const row=index.byId.get(targetId),origin=index.byId.get(source.root)
  const fail=()=>{throw Error('来源块或目标目录已变化，请刷新后核对。')}
  if(!row||!origin||!valid(source.id)||!['heading','list'].includes(source.kind))fail()
  const target=index.location(row),from=index.location(origin)
  const body=blockDestination(index,targetId,position)
  const verify=()=>{
    check()
    if(!source.current(true)||from.book!==source.book||!permittedBooks(books(),source.book,target.book))fail()
  }
  verify()
  if(position!=='inside'){
    // A projected neighbour may be several levels away. Check the actual
    // sibling order just before resolving the native previousPath.
    const siblings=await children(target.book,row.parentId===target.book?'':row.parentId,{throwIfAborted:verify})
    const expected=index.children(row.parentId)
    if(!Array.isArray(siblings)||siblings.length!==expected.length||
      siblings.some((file,i)=>file.id!==expected[i].id||file.sortMode!==6))fail()
    verify()
  }
  const [info,where]=await Promise.all([
    request('/api/block/getBlockInfo',{id:source.id,notebook:source.book}),
    row.kind==='book'?null:request('/api/filetree/getPathByID',{id:targetId})
  ])
  verify()
  const path=origin.kind==='book'?'/'+origin.id+'.sy':from.path
  if(!info||info.rootID!==source.root||info.box!==source.book||info.path!==path||info.publishAccessRequired||
     row.kind!=='book'&&(where?.notebook!==target.book||where.path!==target.path))fail()
  // Keep the editor and nested block handling with SiYuan. Never replay
  // this request after a timeout or reconstruct text from the drag payload.
  const heading=source.kind==='heading'
  try{
    if(heading)return await request('/api/filetree/heading2Doc',{...body,srcHeadingID:source.id})
    return await request('/api/filetree/li2Doc',{...body,srcListItemID:source.id})
  }catch(cause){
    const kind=heading?'标题':'列表项'
    throw Error('无法确认'+kind+'是否已转为文档。请先核对原文和目标目录，避免重复转换。',{cause})
  }
}
function identifySource(win,api,type){
  const el=win.siyuan.dragElement
  if(!el?.isConnected)return null
  if(type.kind==='tab'){
    const id=el.dataset.dragDocumentId
    if(!valid(id))return null
    const tab=api.tabs?.().find(t=>t.headElement===el)
    if(!tab)return null
    const current=()=>{
      if(!el.isConnected||!api.tabs().includes(tab))return false
      const protyle=tab.model?.editor?.protyle
      if(protyle)return protyle.block?.rootID===id
      try{return JSON.parse(el.getAttribute('data-initdata'))?.rootId===id}catch{return false}
    }
    return {kind:'tab',id,el,tab,current}
  }
  if(!el.matches('.protyle-wysiwyg'))return null
  const source=api.editors?.().find(e=>e?.protyle?.wysiwyg?.element===el)?.protyle
  if(!source)return null
  const root=source.block.rootID,book=source.notebookId
  const node=el.querySelector('[data-node-id="'+type.id+'"]')
  const expected=type.kind==='heading'?'NodeHeading':'NodeListItem'
  if(!node||!valid(book)||!valid(root)||node.closest('.av,[data-type="NodeBlockQueryEmbed"]'))return null
  const revision=()=>node.getAttribute('updated')??node.dataset.updated
  const updated=revision(),text=node.textContent,parent=node.parentNode
  const current=(final=false)=>!source.disabled&&source.block.rootID===root&&source.notebookId===book&&
    source.wysiwyg.element===el&&el.isConnected&&el.contains(node)&&node.parentNode===parent&&
    node.dataset.type===expected&&node.dataset.nodeId===type.id&&revision()===updated&&
    (!final||node.textContent===text)
  return {kind:type.kind,id:type.id,el,root,book,current}
}
function acceptPayload(dt,type,source){
  try{
    const raw=dt.getData(type.mime)
    if(!raw)return false
    if(type.kind==='tab'){
      const data=JSON.parse(raw)
      return data.rootId===source.id&&data.tabId===source.tab.id&&typeof data.title==='string'
    }
    // Direct list handles use raw editor HTML in 3.9.1. Its identity
    // comes from the live editor above, never from parsing arbitrary HTML.
    if(type.kind==='list'&&raw.trimStart().startsWith('<'))return true
    const data=JSON.parse(raw)
    return data.version===1&&data.rootID===source.root&&data.notebookID===source.book
  }catch{return false}
}
function bindTreeDrop(root,{api,rows,eligible,submit,signal,notify}){
  const doc=root.ownerDocument,win=doc.defaultView
  let session,preview,hint,interrupted=false
  function hide(){
    preview?.level.removeAttribute('data-incoming')
    preview=null
    hint?.remove()
    hint=null
  }
  function clear(){
    hide()
    session=null
  }
  function typeOf(e){
    return incomingType(e.dataTransfer?.types,win.siyuan?.config?.system?.workspaceDir)
  }
  function start(e){
    clear()
    const type=typeOf(e)
    if(!type||!win.siyuan?.dragElement)return
    const source=identifySource(win,api,type)
    if(source)session={source,type,snapshot:rows(),origin:api.token()}
  }
  function locate(e,type){
    if(interrupted)return
    if(!session)start(e)
    if(!session)return
    const {snapshot,source,origin}=session
    if(type.mime!==session.type.mime||rows()!==snapshot||source.el!==win.siyuan.dragElement||
      !source.current()||!api.ready(origin)||api.busy())return
    const hit=doc.elementFromPoint(e.clientX,e.clientY)
    const line=hit?.closest('.row')
    if(!line||!root.contains(line)||line.closest('[hidden],[inert],.fixed-row'))return
    const targetId=line.querySelector('.label')?.dataset.id
    if(!eligible(targetId))return
    const index=session.index??=moveIndex(snapshot)
    const row=index.byId.get(targetId)
    if(!row)return
    const rect=line.getBoundingClientRect()
    const position=row.kind==='book'||type.kind!=='tab'&&row.sortMode!==6?'inside':
      dropZone(e.clientY-rect.top,rect.height)
    const to=index.location(row)
    let plan,fromBook=source.book
    if(type.kind==='tab'){
      const id=source.id
      plan=planHierarchy(index,{type:'tab',id,ids:[id],targetId,position})
      if(!plan.allowed)return
      fromBook=index.location(index.byId.get(id)).book
    }
    if(!permittedBooks(win.siyuan.notebooks,fromBook,to.book))return
    return {level:line.parentElement,targetId,position,plan,index,row,fromBook,toBook:to.book}
  }
  function over(e){
    const type=typeOf(e)
    if(!type)return
    e.preventDefault()
    e.stopPropagation()
    const next=locate(e,type)
    if(!next){e.dataTransfer.dropEffect='none';hide();return}
    e.dataTransfer.dropEffect='move'
    if(next.level!==preview?.level||next.position!==preview.position){
      hide()
      next.level.dataset.incoming=next.position
      hint=doc.createElement('div')
      hint.className='two-nav-drag-hint'
      const what=type.kind==='tab'?'移动文档':type.kind==='heading'?'标题转为文档':'列表项转为文档'
      hint.textContent=what+' · '+next.row.title+({before:' 之前',after:' 之后',inside:' 内'})[next.position]
      doc.body.append(hint)
    }
    preview=next
    hint.style.left=Math.max(0,Math.min(e.clientX+12,win.innerWidth-hint.offsetWidth-5))+'px'
    hint.style.top=(e.clientY+42>win.innerHeight?e.clientY-40:e.clientY+14)+'px'
  }
  function drop(e){
    const type=typeOf(e)
    if(!type)return
    e.preventDefault()
    e.stopPropagation()
    try{
      const next=locate(e,type)
      const saved=session
      if(type.kind==='tab')saved?.source.tab?.restoreHeadElementOrder?.()
      if(!next||!preview||next.level!==preview.level||next.position!==preview.position||
        next.targetId!==preview.targetId||!acceptPayload(e.dataTransfer,type,saved.source)){
        notify('未确认拖动来源或落点，未执行移动或转换。')
        return
      }
      const {source,snapshot,origin}=saved
      const {targetId,index,position,plan}=next
      const current=()=>!signal.aborted&&rows()===snapshot&&eligible(targetId)&&source.current(true)&&
        permittedBooks(win.siyuan.notebooks,next.fromBook,next.toBook)
      clear()
      if(plan)submit(plan,index,current)
      else api.convert(source,index,targetId,position,current,origin)
    }finally{clear()}
  }
  const options={capture:true,signal}
  // By the time dragstart bubbles to window, SiYuan has populated the MIME
  // types and set dragElement. The first dragover also handles late mounts.
  win.addEventListener('dragstart',e=>{interrupted=false;start(e)},{signal})
  win.addEventListener('dragend',clear,options)
  win.addEventListener('blur',()=>{if(session){interrupted=true;clear()}},{signal})
  win.addEventListener('drop',e=>{if(!root.contains(e.target))clear()},options)
  root.addEventListener('dragenter',e=>{
    if(typeOf(e)){e.preventDefault();e.stopPropagation()}
  },options)
  root.addEventListener('dragover',over,options)
  root.addEventListener('dragleave',e=>{
    if(!root.contains(e.relatedTarget))hide()
  },options)
  root.addEventListener('drop',drop,options)
  signal.addEventListener('abort',clear,{once:true})
}
module.exports={bindTreeDrop,blockDestination,incomingType,acceptPayload,convertBlock,permittedBooks}
