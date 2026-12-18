const {moveIndex,createSortHint,planChange}=require('./moves')
const {dropZone,moveTargetSafe,planHierarchy}=require('./hierarchy')
// Keep the gesture inside the dock. Never hand a SiYuan native drag payload
// to the editor or the original document tree.
function bindRowDrag(root,getRows,selected,move,released,planner={moveIndex,createSortHint,planChange}){
  const listeners=new AbortController()
  let drag,frame=null,blockClick=false
  function listen(node,event,handler){
    node.addEventListener(event,handler,{capture:true,signal:listeners.signal})
  }
  function clear(){
    if(!drag)return
    if(frame!==null)cancelAnimationFrame(frame)
    frame=null
    const {source,marker,hint,pointer}=drag
    drag=null
    source.classList.remove('sorting')
    marker?.removeAttribute('data-drop')
    hint?.remove()
    root.classList.remove('is-sorting')
    if(source.hasPointerCapture(pointer))source.releasePointerCapture(pointer)
    released?.()
  }
  function down(e){
    if(drag)return
    blockClick=false
    if(e.button!==0||!e.isPrimary||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.pointerType==='touch')return
    const source=e.target.closest('.label')
    const marking=root.classList?.contains?.('marking')
    if(!source||source.isConnected===false||source.dataset.kind==='book'||!marking&&source.matches?.('.fixed-row .label'))return
    if(marking&&e.target.closest('.title')===null)blockClick=true
    const rows=getRows()
    if(!rows&&!marking)return
    drag={source,marking,id:source.dataset.id,pointer:e.pointerId,x:e.clientX,y:e.clientY,
      list:source.closest('.scroll'),rows,selection:[...selected],
      ids:selected.has(source.dataset.id)?[...selected]:[source.dataset.id]}
    source.setPointerCapture(e.pointerId)
  }
  function start(){
    drag.active=true
    blockClick=true
    const {rows,id}=drag
    drag.note=drag.source.dataset.kind==='note'
    if(drag.marking)return
    if(drag.list.classList?.contains('pins-unavailable')){
      drag.hintFor=()=>({allowed:false,reason:'置顶状态尚未读回，请稍后再试'})
      return
    }
    if(drag.list.classList?.contains('display-order')){
      drag.hintFor=()=>({allowed:false,reason:'请先清空搜索并切回思源原顺序'})
      return
    }
    try{
      const index=planner.moveIndex(rows)
      const oldHint=planner.createSortHint(index,id)
      const eligible=drag.ids.every(k=>index.byId.get(k)?.kind===index.byId.get(id)?.kind)
      drag.hintFor=action=>{
        if(!eligible)return {allowed:false,reason:'请重选同一栏条目'}
        if(action.type==='sort')return oldHint(action)
        if(!moveTargetSafe(index,drag.ids,action.targetId))return {allowed:false,reason:'不能移入自身或后代'}
        if(action.position==='inside'&&drag.ids.some(k=>index.byId.get(k).parentId===action.targetId))
          return {allowed:false,reason:'选区已有条目位于目标下'}
        return {allowed:true}
      }
      drag.index=index
    }catch(error){
      drag.hintFor=()=>({allowed:false,reason:error.message})
    }
  }
  function showHint(){
    root.classList.add('is-sorting')
    drag.source.classList.add('sorting')
    const hint=document.createElement('div')
    hint.className='two-nav-drag-hint'
    if(drag.note){
      root.querySelector('footer').append(hint)
    }else{
      hint.style.left=hint.style.top='0'
      document.body.append(hint)
    }
    return hint
  }
  function intact(){
    return drag.selection.length===selected.size&&drag.selection.every(k=>selected.has(k))
  }
  function targetList(x,y){
    const el=document.elementFromPoint(x,y)
    const row=el?.closest('.row')
    if(row&&drag.list.contains(row))return {list:drag.list,row}
    const list=el?.closest('.scroll')
    if(list&&root.contains(list)&&!list.closest('[inert],[hidden]')&&list.closest('.nav')&&
       drag.index?.byId.get(drag.id)?.kind==='note')return {list,row}
    return {list:drag.list,row:null}
  }
  function hit(x,y,hitTest=targetList(x,y)){
    const {list,row}=hitTest
    const {id,index}=drag
    if(!row||row.isConnected===false||!list.contains(row)||row.matches?.('.fixed-row .row'))return {}
    const target=row.querySelector('.label')
    const targetId=target?.dataset.id
    if(!targetId||targetId===id)return {}
    const rect=row.getBoundingClientRect()
    const position=dropZone(y-rect.top,rect.height)
    if(!index)return {row,target,action:{position}}
    const from=index.byId.get(id),to=index.byId.get(targetId)
    if(!to||!from||to.kind==='book'||list!==drag.list&&position!=='inside')return {}
    const same=drag.ids.length===1&&from.parentId===to.parentId&&from.kind===to.kind&&
      from.sortMode===6&&position!=='inside'&&!(from.kind==='folder'&&index.byId.get(from.parentId)?.kind==='note')
    return {row,target,action:{type:same?'sort':'drop',targetId,position}}
  }
  function mark(row,position){
    // Match SiYuan's hovered edge for notes. This is a visual marker only:
    // the tree planner still moves relative to the whole sibling subtree.
    let level=row.parentElement
    if(!drag.note&&position==='after'){
      const depth=Number(level.style.getPropertyValue('--depth'))
      while(level.nextElementSibling&&Number(level.nextElementSibling.style.getPropertyValue('--depth'))>depth){
        level=level.nextElementSibling
      }
    }
    drag.marker=level
    level.dataset.drop=position
  }
  function schedule(){
    if(frame===null)frame=requestAnimationFrame(paint)
  }
  function paint(){
    frame=null
    if(!drag?.active||drag.marking)return
    if(drag.rows!==getRows()){clear();return}
    const {x,y}=drag
    let hitTest=targetList(x,y)
    const {list}=hitTest
    drag.over=list
    const rect=list.getBoundingClientRect()
    if(x>=rect.left&&x<=rect.right&&y>=rect.top&&y<=rect.bottom){
      const delta=y<rect.top+24?-7:y>rect.bottom-24?7:0
      if(delta){
        const top=list.scrollTop
        if(delta<0?top>0:top<list.scrollHeight-list.clientHeight){
          list.scrollTop=top+delta
          // Scrolling may have replaced the row under this very same pointer.
          hitTest=targetList(x,y)
          schedule()
        }
      }
    }
    const {row,target,action}=hit(x,y,hitTest)
    const preview=!intact()?{allowed:false,reason:'选区已变化'}:
      action?drag.hintFor(action):null
    const position=action?.position
    const hint=drag.hint??=showHint()
    if(drag.row!==row||drag.position!==position||drag.reason!==preview?.reason||!hint.textContent){
      drag.row=row
      drag.position=position
      drag.reason=preview?.reason
      drag.marker?.removeAttribute('data-drop')
      drag.marker=null
      if(preview?.allowed)mark(row,position)
      const after=drag.note&&row?.classList?.contains('expanded')?'排在整个分支后　':'排在后面　'
      hint.textContent=preview?.allowed?
        (position==='inside'?'移入　':position==='after'?after:'排在前面　')+target.querySelector('.title').textContent:
        preview?.reason||'拖到条目中间移入，上下沿调整位置'
      hint.classList.toggle('invalid',!!preview&&!preview.allowed)
    }
    if(drag.note)return
    // Percentages refer to the hint itself. Avoid forcing layout to measure it
    // after its text changes, even when the pointer is near a viewport edge.
    hint.style.transform='translate3d(clamp(4px, '+(x+14)+'px, 100vw - 100% - 6px), '+
      'clamp(4px, '+(y+16)+'px, 100vh - 100% - 6px), 0)'
  }
  function motion(e){
    if(!drag||drag.pointer!==e.pointerId)return
    if(!drag.active){
      if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6)return
      start()
    }
    e.preventDefault()
    if(drag.marking)return
    drag.x=e.clientX
    drag.y=e.clientY
    schedule()
  }
  function up(e){
    if(!drag||drag.pointer!==e.pointerId)return
    if(!drag.active){
      if(drag.marking&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>=6)blockClick=true
      clear();return
    }
    e.preventDefault()
    const index=drag.index
    let plan
    try{
      // A pointerup may beat the next frame. Never commit a cached hover target.
      if(drag.index&&drag.source.isConnected!==false&&intact()&&drag.rows===getRows()){
        const {action}=hit(e.clientX,e.clientY)
        if(action&&drag.hintFor(action).allowed)plan=action.type==='sort'?planner.planChange(drag.rows,drag.id,action,index):
          planHierarchy(index,{...action,id:drag.id,ids:drag.ids})
      }
    }finally{clear()}
    if(plan?.allowed)move(plan,index)
  }
  listen(root,'pointerdown',down)
  listen(root,'pointermove',motion)
  listen(root,'scroll',e=>{if(drag?.active&&!drag.marking&&(e.target===drag.list||e.target===drag.over))schedule()})
  listen(root,'pointerup',up)
  listen(root,'pointercancel',clear)
  listen(root,'lostpointercapture',e=>{
    if(drag&&drag.pointer===e.pointerId)clear()
  })
  // In capture phase the editor also blurs when a title takes focus.
  listen(window,'blur',e=>{if(e.target===window)clear()})
  listen(window,'keydown',e=>{
    if(drag&&e.key==='Escape'){
      e.preventDefault()
      e.stopPropagation()
      clear()
    }
  })
  listen(root,'click',e=>{
    if(blockClick&&e.detail!==0){e.preventDefault();e.stopImmediatePropagation();blockClick=false}
  })
  return {clear,engaged:()=>!!drag,dispose(){clear();listeners.abort()}}
}
module.exports={bindRowDrag}
