// Navigator retains pointer capture. SiYuan owns both the preview and the
// transaction. Only one native receiver may be active at any given time.
function offerEffect(transfer,effect){
  try{
    transfer.dropEffect=effect
    if(transfer.dropEffect===effect)return true
    // Electron can ignore writes on a constructed DataTransfer. Only shadow
    // that instance, before dragover. SiYuan may preventDefault AND set
    // 'none' to refuse the drop, so its final value must still be observable.
    return transfer.dropEffect==='none'&&Reflect.defineProperty(transfer,'dropEffect',{
      configurable:true,writable:true,value:effect
    })
  }catch{return false}
}
function headingMarker(receiver){
  const matches=receiver.querySelectorAll('.dragover__top,.dragover__bottom,.dragover__left,.dragover__right')
  // Only an absent marker may still be pending. An invalid one is final.
  if(!matches.length)return undefined
  if(matches.length!==1)return null
  const node=matches[0],id=node.dataset.nodeId
  if(!/^\d{14}-[0-9a-z]{7}$/.test(id)||node.closest('.av,[data-type="NodeBlockQueryEmbed"]'))return null
  const side=['top','bottom','left','right'].find(s=>node.classList.contains('dragover__'+s))
  const updated=node.getAttribute?.('updated')??node.dataset.updated
  return side?{node,id,side,updated}:null
}
function referenceDrag(root,source,schedule,convert){
  const win=root.ownerDocument.defaultView
  const ids=[...new Set(Array.isArray(source)?source:[source])]
  if(!win?.DataTransfer||!win.DragEvent||!ids.length||ids.some(id=>!/^\d{14}-[a-z0-9]{7}$/.test(id)))return
  let active,transfer
  function send(target,type,x=-1,y=-1){
    const event=new win.DragEvent(type,{altKey:active?.kind==='heading',
      bubbles:true,cancelable:true,view:win,dataTransfer:transfer,clientX:x,clientY:y
    })
    target.dispatchEvent(event)
    return event.defaultPrevented
  }
  function scroll(e){
    if(active&&e.target.contains?.(active.receiver))schedule()
  }
  function detach(){
    if(!active)return
    const old=active
    active=null
    win.removeEventListener('scroll',scroll,true)
    return old
  }
  function leave(){
    const old=detach()
    if(old&&send(old.receiver,'dragleave')&&old.kind!=='tabs'){
      old.receiver.dispatchEvent(new win.DragEvent('dragend',{view:win,dataTransfer:transfer}))
    }
  }
  function destination(el,heading=false){
    if(!el?.isConnected||root.contains(el)||win.siyuan?.isPublish||
      el.closest('[data-type="NodeBlockQueryEmbed"],[inert]'))return null
    const bar=el.closest('.layout-tab-bar')
    if(bar){
      if(heading)return null
      const receiver=bar.parentElement
      if(!receiver||receiver.classList.contains('layout-tab-bars--document-drop'))return null
      return {kind:'tabs',receiver}
    }
    const receiver=el.closest('.protyle .protyle-wysiwyg')
    if(!receiver||win.siyuan?.config?.readonly!==false)return null
    if(el.closest('.av,[data-type="NodeAttributeView"]')){
      if(heading)return null
      const item=el.closest('.av__row,.av__gallery-item,.av__gallery-add')
      if(!item||item.classList.contains('av__row--header')||receiver.getAttribute?.('contenteditable')==='false')return null
      return {kind:'database',receiver,item}
    }
    if(heading&&!convert)return null
    return el.isContentEditable?{kind:heading?'heading':'text',receiver}:null
  }
  function same(a,b){
    return !!a&&!!b&&a.receiver===b.receiver&&a.kind===b.kind&&a.item===b.item
  }
  function over(el,x,y,heading=false){
    const next=destination(el,heading)
    if(active&&!same(active,next))leave()
    if(!next)return false
    if(!active){
      transfer=new win.DataTransfer()
      transfer.setData('application/siyuan-file',ids.join(','))
      // Tab headers also support structural moves. Offer only the open payload.
      if(next.kind!=='tabs')transfer.setData('application/siyuan-documents',JSON.stringify({ids}))
      active=next
      win.addEventListener('scroll',scroll,true)
      send(el,'dragenter',x,y)
      if(active!==next)return false
    }
    if(offerEffect(transfer,heading?'move':'copy')&&send(el,'dragover',x,y)&&
      transfer.dropEffect!=='none'&&same(active,next)){
      if(heading)active.marker=headingMarker(active.receiver)
      return true
    }
    leave()
    return false
  }
  function convertAt(el,x,y){
    // Do not turn a last-moment modifier or a stale hover into a mutation.
    // Save the exact node and side from the most recent rendered preview.
    const shown=active
    leave()
    if(!shown?.marker||!same(shown,destination(el,true)))return
    const {marker,receiver}=shown
    const text=marker.node.textContent
    const cancel=new AbortController()
    const stop=()=>cancel.abort()
    for(const name of ['blur','dragstart'])win.addEventListener(name,stop,{signal:cancel.signal})
    win.addEventListener('pointerdown',e=>{
      if(!e.target.closest?.('.two-nav-dialog'))stop()
    },{capture:true,signal:cancel.signal})
    win.addEventListener('keydown',e=>{if(e.key==='Escape')stop()},{signal:cancel.signal})
    const commit=()=>{
      if(cancel.signal.aborted||win.siyuan.dragElement)return false
      const hit=root.ownerDocument.elementFromPoint(x,y)
      if(!same(shown,destination(hit,true)))return false
      const current=()=>!cancel.signal.aborted&&!win.siyuan.dragElement&&
        root.ownerDocument.elementFromPoint(x,y)===hit&&same(shown,destination(hit,true))
      try{
        if(!over(hit,x,y,true))return false
        // On re-entry SiYuan 3.9.1 remembers the block on the first dragover
        // and draws its edge on the next one. Never repeat a rejected hover
        // or a drop, or accept an edge different from the one the user saw.
        if(active.marker===undefined&&(!current()||!over(hit,x,y,true)))return false
        const final=active?.marker
        if(!final||!current()||final.id!==marker.id||final.node!==marker.node||final.side!==marker.side||
          final.updated!==marker.updated||final.node.textContent!==text)return false
        // SiYuan's own Alt-drop performs doc2Heading and refreshes the editor.
        send(hit,'drop',x,y)
        detach()
        // SiYuan reads the edge synchronously, but a rejected request can skip
        // its cleanup. Clear only the edge we handed off, before another drag.
        if(final.node.dataset.nodeId===final.id)final.node.classList.remove('dragover__'+final.side)
        return true
      }finally{leave()}
    }
    Promise.resolve(convert({receiver,marker,ids},commit))
      .catch(()=>console.warn('[siyuan-two-navigator] 未能确认文档转换，请核对来源和目标。'))
      .finally(stop)
  }
  function drop(el,x,y,heading=false){
    if(heading)return convertAt(el,x,y)
    if(active?.kind==='heading'){leave();return}
    if(!over(el,x,y))return
    const last=destination(el)
    if(!same(last,active)||last.kind==='database'&&!last.item.matches(
      '.dragover__top,.dragover__bottom,.dragover__left,.dragover__right')){
      leave()
      return
    }
    detach()
    send(el,'drop',x,y)
  }
  return {over,leave,drop}
}
module.exports={referenceDrag}
