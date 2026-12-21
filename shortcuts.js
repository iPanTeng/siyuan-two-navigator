// Workspace-local references. An unavailable target stays in the list until removed.
function createShortcutStore(scope,io,workspace){
  if(workspace){
    const listeners=new Set()
    const persisted=()=>workspace.read('shortcuts')||[]
    let draft,active=true,ticket=0
    const list=()=>(draft||persisted()).slice()
    const stamp=items=>JSON.stringify([workspace.session(),items])
    const version=()=>stamp(list())
    const notify=()=>{if(active)listeners.forEach(fn=>fn())}
    const stop=workspace.subscribe(keys=>{if(keys.has('shortcuts')&&!draft)notify()})
    async function mutate(id,action,before,start=version()){
      if(!active||start!==version())throw Error('快捷方式顺序已变化，请重新操作')
      const ids=list(),next=ids.filter(x=>x!==id)
      if(action==='add'){
        if(ids.includes(id))return
        next.push(id)
      }else{
        if(!ids.includes(id)||before===id)return
        if(action==='move'){
          const i=before==null?next.length:next.indexOf(before)
          if(i<0)throw Error('目标已变化')
          next.splice(i,0,id)
        }
      }
      const mine=++ticket,basis=draft||workspace.read('shortcuts')
      draft=next
      notify()
      try{
        const result=await workspace.saveChanged({shortcuts:next},{shortcuts:basis},{guard:()=>active})
        if(result.shortcuts!=='confirmed'&&mine===ticket&&active)throw Error('快捷方式未确认保存，已恢复最近确认的顺序。')
      }finally{if(mine===ticket){draft=null;notify()}}
    }
    return {listeners,list,version,bindWorkspace(){},dispose(){active=false;stop();listeners.clear()},has:id=>list().includes(id),
      add:(id,base)=>mutate(id,'add',null,base),remove:(id,base)=>mutate(id,'remove',null,base),
      move:(id,before,base)=>mutate(id,'move',before,base)}
  }
  const keyFor=scope=>'siyuan-two-navigator/shortcuts-v1/'+encodeURIComponent(scope)
  const valid=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(id)
  const listeners=new Set()
  let ids=[],raw,unavailable,key=keyFor(scope)
  function read(){
    if(!scope)throw Error('无法识别工作空间')
    if(!io)throw Error("未连接工作空间")
    const saved=io.getItem(key)
    const value=saved==null?[]:JSON.parse(saved)
    if(!Array.isArray(value)||!value.every(valid))throw Error('快捷方式数据异常')
    raw=saved
    ids=[...new Set(value)]
  }
  try{read()}catch{unavailable=true}
  const notify=()=>listeners.forEach(fn=>fn())
  function save(next){
    if(unavailable)throw Error('快捷方式存储不可用，原数据已保留。')
    const value=JSON.stringify(next)
    try{
      if(io.getItem(key)!==raw){
        read()
        notify()
        throw Error('列表已在其他窗口更改')
      }
      if(value===raw)return
      io.setItem(key,value)
    }catch{throw Error('快捷方式未保存，请核对本机存储和最新列表。')}
    raw=value
    ids=next
    notify()
  }
  return {
    bindWorkspace(next){
      if(scope||!next)return
      scope=next
      key=keyFor(scope)
      try{read();unavailable=false}catch{unavailable=true}
      notify()
    },
    listeners,list:()=>ids.slice(),has:id=>ids.includes(id),
    add(id){
      if(!valid(id))throw Error('快捷方式目标无效')
      if(!ids.includes(id))save([...ids,id])
    },
    remove(id){if(ids.includes(id))save(ids.filter(k=>k!==id))},
    move(id,beforeId){
      if(!ids.includes(id)||id===beforeId)return
      const next=ids.filter(k=>k!==id)
      const index=beforeId==null?next.length:next.indexOf(beforeId)
      if(index<0)return
      next.splice(index,0,id)
      save(next)
    }
  }
}

// Private pointer gesture, separate from document DnD, native drag payloads and undo.
function bindShortcutDrag(box,store,report,released){
  const control=new AbortController()
  let gesture,block=false
  function on(type,fn){box.addEventListener(type,fn,{capture:true,signal:control.signal})}
  function clear(){
    gesture?.over?.removeAttribute('data-edge')
    gesture=null
  }
  function release(){
    if(!gesture)return
    clear()
    released?.()
  }
  on('pointerdown',e=>{
    block=false
    const button=e.target.closest('[data-act=jump]')
    if(!button||!e.isPrimary||e.button||e.pointerType==='touch')return
    gesture={base:store.version?.(),id:button.dataset.id,pointer:e.pointerId,y:e.clientY}
    button.setPointerCapture(e.pointerId)
  })
  on('pointermove',e=>{
    if(!gesture||gesture.pointer!==e.pointerId||(!block&&Math.abs(e.clientY-gesture.y)<5))return
    block=true
    gesture.over?.removeAttribute('data-edge')
    const over=box.ownerDocument.elementFromPoint(e.clientX,e.clientY)?.closest('.shortcut-row')
    gesture.over=null
    if(!over||!box.contains(over))return
    const bounds=over.getBoundingClientRect()
    over.dataset.edge=e.clientY<bounds.top+bounds.height/2?'before':'after'
    gesture.over=over
  })
  on('pointerup',e=>{
    if(!gesture||gesture.pointer!==e.pointerId)return
    const {id,over,base}=gesture
    const valid=over&&box.contains(over)&&over.contains(box.ownerDocument.elementFromPoint(e.clientX,e.clientY))
    const before=over?.dataset.edge==='before'?over?.dataset.key:over?.nextElementSibling?.dataset.key
    clear()
    if(block&&valid)try{Promise.resolve(store.move(id,before,base)).catch(err=>report(err.message))}catch(err){report(err.message)}
    released?.()
  })
  on('pointercancel',release)
  on('lostpointercapture',release)
  on('click',e=>{if(block&&e.detail){block=false;e.stopPropagation();e.preventDefault()}})
  const stop=()=>{clear();control.abort()}
  stop.engaged=()=>!!gesture
  stop.cancel=clear
  return stop
}
module.exports={createShortcutStore,bindShortcutDrag}
