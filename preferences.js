// Only display preferences, document IDs and numeric offsets belong here.
const navigatorSorts={native:'思源原顺序',asc:'标题升序',desc:'标题降序'}
function optionsFor(value={}){
  const defaults={purpleSelection:false,showMore:false,showAdd:false,auto:true,nested:true,rememberTree:true,rememberWidth:true,rememberScroll:true,replayWelcome:false}
  for(const key of Object.keys(defaults))if(typeof value?.[key]==='boolean')defaults[key]=value[key]
  return {...defaults,density:value?.density==='compact'?'compact':'standard',sort:typeof value?.sort==='string'&&Object.hasOwn(navigatorSorts,value.sort)?value.sort:'native'}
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
    out.left=offset(data.left)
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
function createPreferences(workspace,io,notify,preview=false,density,choices,db){
  const keyFor=workspace=>preview?'two-nav-horizontal-v3':'siyuan-two-navigator/layout-v2/'+encodeURIComponent(workspace)
  let key=keyFor(workspace),raw,warned=false,dialog
  try{
    if(db||!preview&&!io||workspace===null)throw Error('No workspace identity')
    if(preview)io??=window.localStorage
    const saved=io.getItem(key)
    raw=saved?JSON.parse(saved):{layout:JSON.parse(io.getItem(preview?'two-nav-horizontal-v2':'siyuan-two-navigator/layout-v1')||'{}')}
  }catch{}
  // A legacy title sort is a display preference, never a native write.
  const legacySort=optionsFor(raw?.options).sort
  const initialOptions=optionsFor(raw?.options)
  if(!preview)initialOptions.sort=optionsFor({sort:raw?.options?.displaySort}).sort
  if(preview)density=undefined
  const listeners=new Set()
  const store={
    choices,options:initialOptions,layout:raw?.layout||{},listeners,
    bindWorkspace(next){
      if(workspace||preview||!next)return
      workspace=next
      key=keyFor(next)
      try{if(preview)io??=window.localStorage}catch{}
    },
    save(data,changed=new Set()){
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
        if(!preview){options.displaySort=options.sort;options.sort=legacySort}
        const layout=layoutFor(store.layout,options)
        if(preview&&options.rememberTree&&store.layout.open)layout.open=store.layout.open
        io.setItem(key,JSON.stringify({options,layout}))
      }
      catch{if(!warned){warned=true;notify?.('本机存储不可用，本次设置仅在当前窗口生效。')}}
    },
    followNative(){
      if(!preview&&store.options.sort!=='native')return store.apply({...store.options,sort:'native'})
    },
    apply(value,intent){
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
      const fields={nested:'搜索包含下级笔记',rememberTree:'记住当前目录和展开状态',rememberWidth:'记住栏宽和收起状态',rememberScroll:'记住目录和各笔记列表的滚动位置'}
      if(!preview)Object.assign(fields,{purpleSelection:'紫色选中与悬停',auto:'自动定位当前笔记',showMore:'显示行尾 ⋮ 更多操作',showAdd:'显示行尾 ＋ 快速新建'})
      box.innerHTML='<h2>Two Navigator 设置</h2>'+
        (choices?'<label>默认目录层级<input name="depth" type="number" min="0" step="1" required></label>'+
          '<small>从笔记本下第一级算起。0 表示仅手动指定。已有手动选择始终优先。</small>':'')+
        '<label>笔记列表排序<select name="sort">'+sortOptions()+'</select></label>'+
        (preview?'':'<small>设置保存在当前思源工作空间。旧浏览器偏好需要重新设置。</small><small>标题排序只改变双栏显示。用中栏按钮打开思源菜单选择排序，会恢复跟随思源，并改变原生树中当前目录的子项顺序。</small>')+
        Object.entries(fields).map(([name,title])=>'<label><input type="checkbox" name="'+name+'">'+title+'</label>').join('')+
        '<small>这里的选项只影响本机的 Two Navigator。搜索结果和标题排序下暂停笔记拖拽。关闭记忆后再开启，从默认位置开始。</small>'+
        (db?'<label><input type="checkbox" name="replayWelcome">重置教程</label>'+
          '<small>导航已打开时，保存后立即重看。否则下次点 N 打开时显示。点「知道了」或按 Esc 后自动关闭开关。</small>':'')+
        '<div class="two-nav-actions"><button>恢复默认</button><button>取消</button><button class="primary">保存</button></div>'
      const depth=box.querySelector('input[name="depth"]')
      const sort=box.querySelector('select'),inputs=[...box.querySelectorAll('input[type="checkbox"]')]
      if(depth)depth.value=String(choices.depth)
      let resetDensity=false
      function fill(opts){if(sort)sort.value=opts.sort;for(const input of inputs)input.checked=opts[input.name]}
      fill(store.options)
      const [reset,cancel,save]=box.querySelectorAll('button')
      const snapshot=store.snapshot?.()
      // Only this dialog's own request survives partial saves and late receipts.
      // Receiving a checked value from a peer must never start a replay.
      let replay=null
      const replayInput=inputs.find(el=>el.name==='replayWelcome')
      if(replayInput)replayInput.onchange=()=>{if(!replayInput.checked)replay=null}
      let refreshLocks=()=>{}
      if(snapshot){
        const fields=[...inputs,...(sort?[sort]:[]),...(depth?[depth]:[])]
        const get=el=>el===sort?sort.value:el===depth?depth.valueAsNumber:el.checked
        const name=el=>el===sort?'sort':el===depth?'depth':el.name
        const show=(el,k)=>{
          const current=k==='depth'?choices.depth:store.options[k]
          if(el===depth){depth.value=String(current);snapshot.depth=current}
          else{
            if(el===sort)sort.value=current
            else el.checked=current
            snapshot.values[k]=current
          }
          const key=store.keyFor(k)
          snapshot.basis[key]=db.read(key)
        }
        // A timeout frees the dialog, but the unfinished key remains owned
        // by its first request. Its late reply cannot erase a subsequent edit.
        const watching=new Map()
        refreshLocks=()=>{
          if(dialog!==box||save.disabled||snapshot.session!==db.session())return
          reset.disabled=false
          for(const el of fields){
            const key=store.keyFor(name(el)),task=db.settled(key)
            el.disabled=!!task
            if(!task)continue
            reset.disabled=true
            if(watching.get(key)===task)continue
            watching.set(key,task)
            task.finally(()=>{
              if(watching.get(key)!==task)return
              watching.delete(key)
              refreshLocks()
              if(dialog===box)store.updateDialog?.()
            })
          }
        }
        snapshot.accept=(field,value,state)=>{
          const input=fields.find(el=>name(el)===field)
          if(field==='replayWelcome'&&replay){
            replay=state==='confirmed'&&value&&input?.checked&&store.options.replayWelcome?'ready':null
          }
          if(input&&get(input)===value)show(input,field)
        }
        let lastReplay=store.options.replayWelcome
        store.updateDialog=()=>{
          if(dialog!==box||snapshot.session!==db.session())return
          if(lastReplay&&!store.options.replayWelcome)replay=null
          lastReplay=store.options.replayWelcome
          if(save.disabled||resetDensity)return
          for(const el of fields){
            const k=name(el)
            if(get(el)===(k==='depth'?snapshot.depth:snapshot.values[k]))show(el,k)
          }
        }
      }
      refreshLocks()
      reset.onclick=()=>{replay=null;resetDensity=true;fill(optionsFor());if(depth)depth.value=String(choices.defaultDepth)}
      cancel.onclick=()=>box.close()
      const controls=[...inputs,sort,depth,save,cancel,reset].filter(Boolean)
      box.oncancel=event=>{if(save.disabled)event.preventDefault()}
      save.onclick=async()=>{
        if(save.disabled||dialog!==box)return
        if(snapshot&&snapshot.session!==db.session()){notify?.('连接已变化，请重新打开设置。');return}
        const editDepth=depth&&!depth.disabled
        const level=depth?.valueAsNumber
        if(editDepth&&(!depth.reportValidity()||!Number.isSafeInteger(level)||level<0)){
          notify?.('目录层级应为非负整数。')
          return
        }
        const value={sort:sort?.value,density:resetDensity?'standard':(snapshot?.values.density??store.options.density)}
        if(sort?.disabled)delete value.sort
        for(const input of inputs)if(!input.disabled)value[input.name]=input.checked
        if(value.replayWelcome===false)replay=null
        if(value.replayWelcome===true&&snapshot?.values.replayWelcome===false)replay='saving'
        for(const el of controls)el.disabled=true
        try{
          if(editDepth&&level!==(snapshot?snapshot.depth:choices.depth)){
            if(!await store.changeDepth(level,snapshot))return
            if(snapshot)snapshot.depth=level
          }
          if(dialog!==box||box.isConnected===false||box.open===false)return
          const saved=await store.apply(value,resetDensity?'reset':undefined,snapshot)
          if(saved===false||dialog!==box||box.isConnected===false||box.open===false)return
          if(replay&&db.busy(store.keyFor('replayWelcome'))){
            notify?.('重置教程仍在等待保存回执，请稍后再保存。')
            return
          }
          if(replay==='ready'&&saved===true&&replayInput.checked&&store.options.replayWelcome&&store.onReplaySaved?.(box)){
            // The guide now owns the live modal and its close handlers.
            store.updateDialog=null
            dialog=null
            return
          }
          box.close()
        }finally{
          if(dialog===box){
            for(const el of controls)el.disabled=false
            refreshLocks()
            store.updateDialog?.()
          }
        }
      }
      box.onclose=()=>{if(dialog===box)store.updateDialog=null;box.remove()}
      document.body.append(box)
      box.showModal()
    },
    dispose(){store.updateDialog=null;choices?.dispose();dialog?.remove();listeners.clear()}
  }
  return store
}
function sortOptions(){
  return Object.entries(navigatorSorts).map(([key,title])=>'<option value="'+key+'">'+title+'</option>').join('')
}
module.exports={navigatorSorts,sortOptions,layoutScope,optionsFor,layoutFor,createPreferences}
