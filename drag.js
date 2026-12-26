const {moveIndex,createSortHint,planChange}=require('./moves')
const {dropZone,moveTargetSafe,planHierarchy}=require('./hierarchy')
const {referenceDrag}=require('./reference-drag')
function headingKey(e){return !!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey}
function modified(e){return e.altKey||e.ctrlKey||e.metaKey||e.shiftKey}
function bindRowDrag(root,getRows,selected,move,released,planner={moveIndex,createSortHint,planChange},native){
  const listeners=new AbortController()
  let drag,frame=null,blockClick=false
  function listen(node,event,handler){
    node.addEventListener(event,handler,{capture:true,signal:listeners.signal})
  }
  function clear(){
    if(!drag)return
    if(frame!==null)cancelAnimationFrame(frame)
    frame=null
    const {source,marker,hint,pointer,reference}=drag
    drag.sourceWatch?.disconnect()
    drag=null
    reference?.leave()
    root.classList.remove('can-pin')
    source.classList.remove('sorting')
    marker?.removeAttribute('data-drop')
    hint?.remove()
    root.classList.remove('is-sorting')
    if(source.hasPointerCapture(pointer))source.releasePointerCapture(pointer)
    released?.()
  }
  // Removing the captured label can send pointerup and lostpointercapture
  // outside this panel. Watch child changes only during an external preview.
  function watchSource(current){
    const Observer=root.ownerDocument.defaultView.MutationObserver
    if(!Observer)return
    const watch=new Observer(()=>{
      if(drag===current&&current.sourceWatch===watch&&!current.source.isConnected)clear()
    })
    watch.observe(root,{childList:true,subtree:true})
    current.sourceWatch=watch
  }
  function down(e){
    if(drag)return
    blockClick=false
    if(e.button!==0||!e.isPrimary||e.ctrlKey||e.metaKey||e.shiftKey||e.pointerType==='touch')return
    const source=e.target.closest('.label')
    const marking=root.classList?.contains?.('marking')
    if(!source||source.isConnected===false)return
    const book=source.dataset.kind==='book'
    const fixed=!marking&&source.matches?.('.fixed-row .label')
    if(e.altKey&&(!native?.heading||marking||book))return
    if(book&&(marking||!native?.books())||fixed&&(!native?.pins()||!source.closest('[data-pinned]')))return
    if(marking&&e.target.closest('.title')===null)blockClick=true
    const rows=getRows()
    if(!rows&&!marking)return
    drag={source,marking,book,fixed,altStart:!!e.altKey,id:source.dataset.id,pointer:e.pointerId,x:e.clientX,y:e.clientY,
      list:source.closest('.scroll'),rows,selection:[...selected],
      ids:selected.has(source.dataset.id)?[...selected]:[source.dataset.id]}
    source.setPointerCapture(e.pointerId)
  }
  function start(){
    drag.active=true
    blockClick=true
    const {rows,id,ids:sourceIds}=drag
    drag.note=drag.source.dataset.kind==='note'
    if(drag.marking)return
    if(drag.book||drag.fixed)drag.ids=[id]
    if(!drag.book&&root.classList?.contains?.('live')){
      // Selection order can be reversed. Keep every selected document,
      // including descendants, in the order shown by the source list.
      // Fixed rows move individually. Still check the original selection for pinning.
      const picked=new Set(sourceIds)
      const ordered=drag.ids.length>1&&drag.list.querySelectorAll?
        [...drag.list.querySelectorAll('.label')].map(el=>el.dataset.id).filter(k=>picked.has(k)):drag.ids
      const docs=new Map(rows.filter(r=>r.kind!=='book'&&picked.has(r.id)).map(r=>[r.id,r.kind]))
      if(ordered.length===drag.ids.length&&(drag.fixed||docs.size===picked.size)&&ordered.every(k=>docs.has(k))){
        drag.reference=referenceDrag(root,ordered,schedule,native?.heading&&
          ((target,commit)=>native.heading(target,rows,commit)))
        // Folders can be referenced, but only notes appear in the pinned list.
        if(drag.note&&sourceIds.every(k=>docs.get(k)==='note')){
          drag.pinIds=ordered
          if(native?.pins())root.classList.add('can-pin')
        }
      }
    }
    if(drag.book||drag.fixed)return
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
    if(native&&el&&root.contains(el)&&!el.closest('[inert],[hidden]')){
      const pin=el.closest('.fixed-row[data-pinned],.pin-bar,.pin-empty')
      if(pin)return {list:pin.closest('.pinned-sticky,.scroll')||root.querySelector('.list .scroll'),pin}
    }
    const row=el?.closest('.row')
    if(row&&drag.list.contains(row))return {list:drag.list,row}
    const list=el?.closest('.scroll')
    if(list&&root.contains(list)&&!list.closest('[inert],[hidden]')&&list.closest('.nav')&&
       drag.index?.byId.get(drag.id)?.kind==='note')return {list,row}
    return {list:drag.list,row:null,element:el}
  }
  function hit(x,y,hitTest=targetList(x,y)){
    const {list,row,pin}=hitTest
    const {id,index}=drag
    if(pin&&drag.pinIds&&native.pins()){
      const targetID=pin.dataset.pinned||''
      if(drag.pinIds.includes(targetID))return {}
      const rect=pin.getBoundingClientRect()
      const after=!!targetID&&y>=rect.top+rect.height/2
      return {row:pin,target:pin,action:{type:'native',kind:drag.fixed?'repin':'pin',
        ids:drag.pinIds,targetID,after,position:targetID?(after?'after':'before'):'inside'}}
    }
    if(drag.fixed)return {}
    if(!row||row.isConnected===false||!list.contains(row)||row.matches?.('.fixed-row .row'))return {}
    const target=row.querySelector('.label')
    const targetId=target?.dataset.id
    if(!targetId||targetId===id)return {}
    const rect=row.getBoundingClientRect()
    const position=dropZone(y-rect.top,rect.height)
    if(drag.book){
      if(!native.books()||target.dataset.kind!=='book')return {}
      const after=y>=rect.top+rect.height/2
      return {row,target,action:{type:'native',kind:'books',ids:[id],targetID:targetId,after,position:after?'after':'before'}}
    }
    if(!index)return {row,target,action:{position}}
    const from=index.byId.get(id),to=index.byId.get(targetId)
    if(!to||!from||to.kind==='book'&&(!native||position!=='inside')||list!==drag.list&&position!=='inside')return {}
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
    // Reuse this frame's hit test. Only a point outside the row targets
    // can reach the editor. Returning to the dock restores its normal hints.
    if(drag.reference){
      const current=drag
      const el=hitTest.element&&(!drag.modified||drag.heading)&&drag.source.isConnected&&intact()?hitTest.element:null
      const previewing=drag.reference.over(el,x,y,drag.heading)
      if(drag!==current)return
      if(previewing){
        if(!current.source.isConnected){clear();return}
        if(!current.sourceWatch)watchSource(current)
      }else if(current.sourceWatch){
        current.sourceWatch.disconnect()
        current.sourceWatch=null
      }
      if(previewing||drag.heading||drag.altStart){
        drag.marker?.removeAttribute('data-drop')
        drag.marker=null
        drag.hint?.remove()
        drag.hint=null
        return
      }
    }
    const {row,target,action}=hit(x,y,hitTest)
    const preview=!intact()?{allowed:false,reason:'选区已变化'}:
      action?.type==='native'?{allowed:!drag.modified}:action?drag.hintFor(action):null
    const position=action?.position
    const hint=drag.hint??=showHint()
    if(drag.row!==row||drag.position!==position||drag.reason!==preview?.reason||!hint.textContent){
      drag.row=row
      drag.position=position
      drag.reason=preview?.reason
      drag.marker?.removeAttribute('data-drop')
      drag.marker=null
      if(preview?.allowed){
        if(action.type==='native'){
          drag.marker=action.kind==='books'?row.parentElement:row
          drag.marker.dataset.drop=position
        }else mark(row,position)
      }
      const after=drag.note&&row?.classList?.contains('expanded')?'排在整个分支后　':'排在后面　'
      const nativeHint=action?.kind==='books'?'调整笔记本顺序':action?.kind==='repin'?'调整置顶顺序':'置顶文档'
      hint.textContent=preview?.allowed?
        action.type==='native'?nativeHint:
        (position==='inside'?'移入　':position==='after'?after:'排在前面　')+target.querySelector('.title').textContent:
        preview?.reason||(drag.book?'拖到其他笔记本调整顺序':drag.fixed?'拖到置顶项调整顺序':'拖到条目中间移入，上下沿调整位置')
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
    drag.heading=headingKey(e)
    drag.modified=modified(e)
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
    let plan,operation
    const snapshot=drag.rows
    try{
      // A pointerup may beat the next frame. Never commit a cached hover target.
      if((!index&&!drag.reference&&!drag.book&&!drag.fixed)||drag.source.isConnected===false||!intact()||drag.rows!==getRows())return
      const point=targetList(e.clientX,e.clientY)
      if(point.element&&(!modified(e)||headingKey(e))&&drag.reference){
        drag.reference.drop(point.element,e.clientX,e.clientY,headingKey(e))
        return
      }
      if(drag.heading||drag.altStart||e.altKey)return
      const {action}=hit(e.clientX,e.clientY,point)
      if(action?.type==='native'){
        if(!modified(e))operation=action
      }else if(index&&action&&drag.hintFor(action).allowed)plan=action.type==='sort'?planner.planChange(drag.rows,drag.id,action,index):
        planHierarchy(index,{...action,id:drag.id,ids:drag.ids})
    }finally{clear()}
    if(operation)native.arrange(operation,snapshot)
    else if(plan?.allowed)move(plan,index)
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
  function modifier(e){
    if(!drag?.active||!drag.reference||!['Alt','Shift','Control','Meta'].includes(e.key))return
    drag.modified=modified(e)
    drag.heading=headingKey(e)
    schedule()
  }
  listen(window,'keyup',modifier)
  listen(window,'keydown',e=>{
    modifier(e)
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
