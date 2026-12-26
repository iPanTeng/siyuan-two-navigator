const {settingsHTML,bindSettings}=require('./preferences-view')
// Only display preferences, document IDs and numeric offsets belong here.
const navigatorSorts={native:'思源原顺序',asc:'标题升序',desc:'标题降序'}
function optionsFor(value={}){
  const defaults={purpleSelection:false,showMore:false,showAdd:false,auto:true,nested:true,rememberTree:true,rememberWidth:true,rememberScroll:true}
  for(const key of Object.keys(defaults))if(typeof value?.[key]==='boolean')defaults[key]=value[key]
  const markStyle=['dot','none'].includes(value?.markStyle)?value.markStyle:'line'
  return {...defaults,markStyle,density:value?.density==='compact'?'compact':'standard',sort:typeof value?.sort==='string'&&Object.hasOwn(navigatorSorts,value.sort)?value.sort:'native'}
}
function layoutFor(raw,options,find){
  const data=raw||{},out={}
  const valid=id=>typeof id==='string'&&id.length<=128&&(!find||find(id))
  const offset=n=>Number.isFinite(n)&&n>=0?Math.min(n,1e8):0
  if(options.rememberTree){
    out.expanded=Array.isArray(data.expanded)?data.expanded.filter(valid):[]
    if(valid(data.dir)&&find?.(data.dir)?.kind!=='note')out.dir=data.dir
  }
  if(options.rememberWidth){
    for(const key of ['ratio','end'])if(Number.isFinite(data[key])&&data[key]>0&&data[key]<=1)out[key]=data[key]
    if(['left','right'].includes(data.hidden))out.hidden=data.hidden
  }
  if(options.rememberScroll){
    if(data.left!==undefined)out.left=offset(data.left)
    out.positions=Array.isArray(data.positions)?data.positions.filter(x=>Array.isArray(x)&&valid(x[0])).slice(-100).map(([id,n])=>[id,offset(n)]):[]
  }
  return out
}
// SiYuan may redact the workspace directory in browser-desktop. Its system
// ID is shared by local kernels. Use a stable notebook, including closed ones.
function layoutScope(path,books){
  if(path)return path
  const first=(books||[]).map(b=>b.id).filter(id=>/^\d{14}-[a-z0-9]{7}$/.test(id)).sort()[0]
  return first?'book-'+first:null
}
function createPreferences(workspace,io,notify,preview=false,choices,db,nativeLocate){
  // Only the standalone preview and explicitly injected adapters use a key.
  const keyFor=workspace=>preview?'two-nav-horizontal-v3':io&&'layout/'+encodeURIComponent(workspace)
  let key=keyFor(workspace),raw,warned=false,dialog
  // Unknown extension keys must never override a standard preference.
  const extraKeys=['markStyle']
  function combined(settings,extra){
    const options={...settings}
    for(const key of extraKeys)options[key]=extra?.[key]
    return options
  }
  if(db)raw={options:combined(db.get('settings'),db.get('settings-extra')),layout:{...db.get('tree'),...db.get('width'),...db.get('scroll')}}
  else try{
    if(workspace===null)throw Error('No workspace identity')
    if(preview)io??=window.localStorage
    const saved=io.getItem(key)
    if(saved)raw=JSON.parse(saved)
    else if(preview)raw={layout:JSON.parse(io.getItem('two-nav-horizontal-v2')||'{}')}
  }catch{}
  function currentOptions(value){
    const options=optionsFor(value)
    // A legacy local value is only a fallback on hosts without the native field.
    if(!nativeLocate)return options
    return {...options,get auto(){return nativeLocate.read()??options.auto}}
  }
  const initialOptions=currentOptions(raw?.options)
  if(!preview)initialOptions.sort=optionsFor({sort:raw?.options?.displaySort}).sort
  const listeners=new Set()
  const store={
    choices,options:initialOptions,layout:raw?.layout||{},listeners,editable:db?.editable,token:db?.token,
    bindWorkspace(next){
      if(workspace||preview||!next)return
      workspace=next
      key=keyFor(next)
    },
    flushScroll,
    saveScroll(changes,origin=db?.token?.(),delay=0){
      if(!db||closed||refreshing||!store.options.rememberScroll)return
      if(db.editable?.(origin)===false)return
      if(scrollOrigin!==origin)discardScroll()
      scrollOrigin=origin
      for(const [dir,top] of changes){
        scrollEdits.delete(dir)
        scrollEdits.set(dir,top)
      }
      if(!delay)return flushScroll()
      clearTimeout(scrollTimer)
      scrollTimer=setTimeout(flushScroll,delay)
    },
    save(data,changed=new Set()){
      if(db)return saveLayout(data)
      store.layout=layoutFor(data,store.options)
      if(!preview&&!workspace)return
      if(preview&&store.options.rememberTree&&typeof data?.open==='string')store.layout.open=data.open
      try{
        // A stale dock can save its scroll position long after another window
        // selected a new density. Merge only fields explicitly changed here.
        const options={...store.options}
        let disk
        try{disk=JSON.parse(io.getItem(key)||'null')?.options}catch{}
        if(disk&&typeof disk==='object'){
          const latest=optionsFor(disk)
          if(!preview)latest.sort=optionsFor({sort:disk.displaySort}).sort
          for(const k of Object.keys(options))if(!changed.has(k))options[k]=latest[k]
        }
        if(!preview){options.displaySort=options.sort;options.sort=optionsFor(disk).sort}
        const layout=layoutFor(store.layout,options)
        if(preview&&options.rememberTree&&store.layout.open)layout.open=store.layout.open
        io.setItem(key,JSON.stringify({options,layout}))
      }
      catch{if(!warned){warned=true;notify?.('本机存储不可用，本次设置仅在当前窗口生效。')}}
    },
    followNative(){
      if(!preview&&store.options.sort!=='native')store.apply({...store.options,sort:'native'})
    },
    apply(value,intent,depth,origin){
      if(db)return applySettings(value,intent,depth,origin)
      const previous=store.options
      store.options=optionsFor(value)
      const changed=new Set(Object.keys(store.options).filter(k=>previous[k]!==store.options[k]))
      const redraw=changed.size>0
      if(intent==='density')changed.add('density')
      if(intent==='reset'||value&&Object.keys(value).length===0)Object.keys(store.options).forEach(k=>changed.add(k))
      store.save(store.layout,changed)
      if(redraw)for(const fn of listeners)fn(previous)
    },
    open(){
      // close events are queued. A second entry may reopen in the same frame.
      if(dialog?.isConnected&&dialog.open)return
      dialog?.remove()
      const box=dialog=document.createElement('dialog')
      box.className='two-nav-dialog two-nav-preferences'
      box.setAttribute('aria-label','Two Navigator 设置')
      const origin=db&&{options:{...store.options},base:db.get('settings'),extra:db.get('settings-extra'),depth:choices.depth}
      box.innerHTML=settingsHTML({choices,preview,db},sortOptions())
      const depth=box.querySelector('input[name="depth"]')
      const sort=box.querySelector('select[name=sort]')??box.querySelector('select'),checks=[...box.querySelectorAll('input[type="checkbox"]')]
      const markStyle=box.querySelector('select[name=markStyle]')
      const replay=checks.find(input=>input.name==='replayWelcome')
      const auto=nativeLocate&&checks.find(input=>input.name==='auto')
      const inputs=checks.filter(input=>input!==replay&&input!==auto)
      const [reset,cancel,save]=box.querySelectorAll('.two-nav-actions button')
      let openedAuto
      function refreshAuto(){
        if(!auto||dialog!==box||save.disabled)return
        if(typeof openedAuto==='boolean'&&auto.checked!==openedAuto)return
        openedAuto=nativeLocate.read()
        auto.disabled=typeof openedAuto!=='boolean'
        auto.checked=openedAuto===true
      }
      refreshAuto()
      if(auto)window.addEventListener('focus',refreshAuto)
      if(depth)depth.value=String(choices.depth)
      const view=bindSettings(box,depth)
      let resetDensity=false
      function fill(opts){
        if(sort)sort.value=opts.sort
        if(markStyle)markStyle.value=opts.markStyle
        for(const input of inputs)input.checked=opts[input.name]
      }
      fill(store.options)
      // This one-shot action belongs to this workspace, never to settings.json.
      let prior=db?.get('tutorial'),proposal
      if(replay)replay.checked=!!prior.request
      function refreshReplay(group){
        if(!replay||group!=='tutorial'||save.disabled||dialog!==box||resetDensity)return
        if(replay.checked===!!prior.request){
          prior=db.get(group)
          replay.checked=!!prior.request
        }
      }
      if(replay)db.listeners.add(refreshReplay)
      const detach=()=>{
        if(replay)db.listeners.delete(refreshReplay)
        if(auto)window.removeEventListener('focus',refreshAuto)
      }
      box.onclose=()=>{detach();box.remove()}
      async function saveReplay(){
        // An earlier timed-out request may have reached disk while the user
        // unchecked the box. Cancel only our own request in that case.
        if(proposal&&!replay.checked&&db.get('tutorial').request===proposal.request)prior=proposal
        if(replay.checked===!!prior.request)return true
        if(replay.checked&&!proposal){
          const bytes=crypto.getRandomValues(new Uint8Array(16))
          proposal={request:Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')}
        }
        // Reuse this ID on retry. A late reply cannot turn a peer's save into a replay.
        try{return await db.save('tutorial',replay.checked?proposal:{},prior)}
        catch(error){
          if(!closed)notify?.('重置教程未确认保存。'+error.message)
          return false
        }
      }
      reset.onclick=()=>{
        resetDensity=true
        fill(optionsFor())
        if(auto){auto.checked=openedAuto===true;refreshAuto()}
        if(depth){depth.value=String(choices.defaultDepth);depth.oninput()}
        if(replay)replay.checked=false
      }
      cancel.onclick=()=>box.close()
      // SiYuan's window keydown can suppress the native dialog cancel.
      box.onkeydown=e=>{
        if(dialog!==box||e.key!=='Escape'||e.isComposing||e.keyCode===229||e.defaultPrevented)return
        e.stopPropagation()
        e.preventDefault()
        if(!save.disabled)box.close()
      }
      box.oncancel=event=>{if(save.disabled)event.preventDefault()}
      const controls=[...view.buttons,...checks,depth,sort,markStyle,save,reset,cancel].filter(Boolean)
      if(depth&&store.organize)bindOrganizer(box,depth,controls,store.organize,()=>!closed&&dialog===box&&box.open,refreshAuto)
      save.onclick=async()=>{
        if(save.disabled||dialog!==box)return
        // Other settings may finish saving after a disconnect or switch.
        const autoOrigin=auto?db.token():undefined
        const value={sort:sort?.value,markStyle:markStyle?.value??store.options.markStyle,density:resetDensity?'standard':store.options.density}
        for(const input of inputs)value[input.name]=input.checked
        for(const el of controls)el.disabled=true
        try{
          const ok=await store.apply(value,resetDensity?'reset':undefined,undefined,origin)
          if(ok===false||dialog!==box||!box.isConnected)return
          if(replay)resetDensity=false
          if(auto&&typeof openedAuto==='boolean'&&auto.checked!==openedAuto){
            try{
              await nativeLocate.save(auto.checked,autoOrigin)
              openedAuto=auto.checked
            }catch{
              if(!closed&&dialog===box&&box.isConnected)
                notify?.('思源自动定位未确认保存，请核对思源设置。其他已保存的选项不受影响。')
              return
            }
            if(dialog!==box||!box.isConnected)return
          }
          if(replay){
            if(!await saveReplay()||dialog!==box||!box.isConnected)return
            if(proposal&&replay.checked&&db.get('tutorial').request===proposal.request&&store.onReplaySaved?.(box)){
              detach()
              dialog=null
              return
            }
          }
          box.close()
        }finally{
          if(dialog===box){
            for(const el of controls)el.disabled=false
            refreshAuto()
            // Disabling the focused button can leave Esc outside the still-open dialog.
            if(box.open&&box.isConnected&&document.activeElement===document.body){
              cancel.focus({preventScroll:true})
            }
          }
        }
      }
      document.body.append(box)
      box.showModal()
    },
    dispose(){choices?.dispose();dialog?.close();dialog?.remove();listeners.clear()}
  }
  const layoutKeys={tree:['dir','expanded'],width:['ratio','end','hidden'],scroll:['left','positions']}
  const memory={tree:'rememberTree',width:'rememberWidth',scroll:'rememberScroll'}
  const tails=new Map()
  let refreshing=false,closed=false,scrollOrigin,scrollTimer
  // One pending set per window. Only the kernel knows the latest other offsets.
  const scrollEdits=new Map()
  function discardScroll(){
    clearTimeout(scrollTimer)
    scrollTimer=undefined
    scrollEdits.clear()
  }
  function flushScroll(){
    clearTimeout(scrollTimer)
    scrollTimer=undefined
    if(!scrollEdits.size)return
    if(db.editable?.(scrollOrigin)===false)return discardScroll()
    return queue('scroll',takeScroll,scrollOrigin)
  }
  function takeScroll(){
    if(scrollTimer!==undefined||!scrollEdits.size||!store.options.rememberScroll)return
    const patch={}
    if(scrollEdits.has(null)){
      patch.left=scrollEdits.get(null)
      scrollEdits.delete(null)
    }
    if(scrollEdits.size)patch.positions=[...scrollEdits].slice(-100)
    scrollEdits.clear()
    return patch
  }
  function clearLayout(g){
    if(g==='scroll')discardScroll()
    return queue(g,{})
  }
  function queue(g,next,origin){
    const scroll=g==='scroll',resetScroll=scroll&&typeof next!=='function'
    if(!scroll&&!tails.has(g)&&JSON.stringify(db.get(g))===JSON.stringify(next))return
    const prev=tails.get(g)
    origin??=db.token?.()
    if(db.editable?.(origin)===false)return
    const task=Promise.resolve(prev).then(async()=>{
      // A reset must run before subsequent partial scroll updates.
      if(closed||(!resetScroll&&tails.get(g)!==task))return
      if(origin!==db.token?.()){
        if(scroll&&scrollOrigin===origin)discardScroll()
        return
      }
      // Scroll patches omit the window's cached offsets, even for a return to zero.
      const base=scroll?{}:db.get(g)
      const value=typeof next==='function'?next():next
      if(!value||(!scroll&&JSON.stringify(base)===JSON.stringify(value)))return
      try{await db.save(g,value,base)}catch(e){notify?.(e.message)}
    }).finally(()=>{if(tails.get(g)===task)tails.delete(g)})
    tails.set(g,task)
    return task
  }
  function saveLayout(data){
    if(refreshing||closed)return
    // A redraw or automatic reveal can change the viewport without user input.
    store.layout=layoutFor({...data,left:store.layout.left,positions:store.layout.positions},store.options)
    return Promise.all(Object.entries(layoutKeys).map(([g,fields])=>{
      if(g==='scroll'||!store.options[memory[g]])return
      return queue(g,Object.fromEntries(fields.filter(k=>store.layout[k]!==undefined).map(k=>[k,store.layout[k]])))
    }))
  }
  async function applySettings(value,intent,depth,origin){
    const previous=origin?.options||store.options,next=optionsFor(value)
    const reset=intent==='reset',token=db.token?.()
    const normal={},extra={}
    for(const key of Object.keys(next)){
      if(nativeLocate&&key==='auto')continue
      if(!reset&&next[key]===previous[key]&&key!==intent)continue
      const patch=extraKeys.includes(key)?extra:normal
      patch[key==='sort'?'displaySort':key]=next[key]
    }
    // Snapshot both bases before the first await. Each file has its own acknowledgement.
    const writes=[
      ['settings',normal,'base',origin?.base??db.get('settings')],
      ['settings-extra',extra,'extra',origin?.extra??db.get('settings-extra')]
    ]
    let savedNormal=false
    try{
      for(const [group,patch,slot,base] of writes){
        if(!Object.keys(patch).length)continue
        if(closed||token!==db.token?.())throw Error('会话已变化，请重新打开设置。')
        if(!await db.save(group,patch,base))return false
        savedNormal=group==='settings'
        // Keep a failed second save retryable without claiming peer updates.
        if(origin){
          origin[slot]={...base,...patch}
          for(const [key,v] of Object.entries(patch))origin.options[key==='displaySort'?'sort':key]=v
        }
      }
      if(reset){
        delete store.layout.left
        delete store.layout.positions
        for(const fn of listeners)fn(store.options,true)
        await Promise.all(Object.keys(layoutKeys).map(clearLayout))
      }
      return true
    }catch(e){
      notify?.((savedNormal?'常规设置已保存，文件夹标记样式未确认。':'')+e.message)
      return false
    }
  }
  function receive(g,values,external,was){
    if(closed)return
    if(g==='scroll'){
      // Refresh the restore snapshot only. Ordinary reads never cancel user input.
      delete store.layout.left
      delete store.layout.positions
      if(store.options.rememberScroll)Object.assign(store.layout,values)
      if(external&&was&&Object.keys(was).length&&!Object.keys(values).length){
        discardScroll()
        for(const fn of listeners)fn(store.options,true)
      }
      return
    }
    if(g!=='settings'&&g!=='settings-extra')return
    const prev=store.options
    const settings=g==='settings'?values:db.get('settings')
    const extra=g==='settings-extra'?values:db.get('settings-extra')
    store.options=currentOptions({...combined(settings,extra),sort:settings?.displaySort})
    refreshing=true
    try{
      if(g==='settings'){
        for(const [group,key] of Object.entries(memory))if(!store.options[key]&&prev[key])clearLayout(group)
        store.layout=layoutFor(store.layout,store.options)
        choices.acceptDepth?.(values.depth)
      }
      if(Object.keys(prev).some(k=>prev[k]!==store.options[k]))for(const fn of listeners)fn(prev)
    }finally{refreshing=false}
  }
  if(db){
    db.listeners.add(receive)
    const dispose=store.dispose
    store.dispose=()=>{closed=true;discardScroll();db.listeners.delete(receive);dispose()}
  }
  return store
}
function sortOptions(){
  return Object.entries(navigatorSorts).map(([key,title])=>'<option value="'+key+'">'+title+'</option>').join('')
}
module.exports={navigatorSorts,sortOptions,layoutScope,optionsFor,layoutFor,createPreferences}

// This action is independent of the general settings Save / Reset buttons.
function bindOrganizer(box,depth,controls,organize,live,refreshAuto){
  const button=box.querySelector('[data-arrange]'),status=box.querySelector('.np-summary')
  const prompt=box.querySelector('.np-confirm'),rule=prompt.querySelector('[data-rule]')
  const back=prompt.querySelector('[data-back]'),confirm=prompt.querySelector('[data-confirm]')
  const initial=status.textContent,example=depth.oninput
  controls.push(button)
  depth.oninput=()=>{example();status.textContent=initial}
  let pending
  function dismiss(){
    pending=null
    prompt.close()
    if(live())button.focus({preventScroll:true})
  }
  back.onclick=dismiss
  prompt.oncancel=e=>{e.preventDefault();dismiss()}
  prompt.onkeydown=e=>{
    e.stopPropagation()
    if(e.key!=='Escape'||e.isComposing||e.keyCode===229||e.defaultPrevented)return
    e.preventDefault()
    dismiss()
  }
  button.onclick=()=>{
    if(button.disabled||prompt.open||!live())return
    const limit=depth.valueAsNumber
    if(!Number.isSafeInteger(limit)||limit<0){status.textContent='请输入非负整数。';return}
    try{
      pending={limit,context:organize.capture()}
      rule.textContent=limit===0?'按 0 级整理，所有文档都进入笔记栏。':
        '前 '+limit+' 级文档进入目录栏，其余进入笔记栏。'
      prompt.showModal()
      back.focus({preventScroll:true})
    }catch(error){pending=null;status.textContent=error.message}
  }
  confirm.onclick=async()=>{
    if(!prompt.open||!pending||!live())return
    const {limit,context}=pending
    pending=null
    prompt.close()
    if(limit!==depth.valueAsNumber){status.textContent='层级已变化，请重新确认。';return}
    for(const el of controls)el.disabled=true
    try{
      status.textContent='正在整理所有笔记本…'
      const count=await organize.apply(limit,context,live)
      if(live())status.textContent='已按 '+limit+' 级整理全部 '+count+' 个笔记本。'
    }catch(error){if(live())status.textContent=error.message}
    finally{
      if(live()){
        for(const el of controls)el.disabled=false
        refreshAuto()
        if(document.activeElement===document.body)button.focus({preventScroll:true})
      }
    }
  }
}
