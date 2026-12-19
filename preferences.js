// Only display preferences, document IDs and numeric offsets belong here.
const navigatorSorts={native:'思源原顺序',asc:'标题升序',desc:'标题降序'}
function optionsFor(value={}){
  const defaults={purpleSelection:false,showMore:false,showAdd:false,auto:true,nested:true,rememberTree:true,rememberWidth:true,rememberScroll:true}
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
// SiYuan's data/storage/local.json is independent of the renderer port.
// onload may precede the host cache, so read the kernel before mounting.
// Only an explicit density choice (or a legacy compact value) goes here.
function workspaceDensity(siyuan,request,notify){
  const key='siyuan-two-navigator-density-v1'
  let tail=Promise.resolve(),revision=0,disposed=false,initial=siyuan.storage?.[key],loaded=false
  return {
    async load(){
      let timer
      try{
        const data=await Promise.race([
          request('/api/storage/getLocalStorage',{}),
          new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('density timeout')),2000)})
        ])
        if(!data||typeof data!=='object'||Array.isArray(data))throw Error('invalid local storage')
        initial=data[key]
        loaded=true
      }catch{
        initial=siyuan.storage?.[key]
        if(!disposed)notify?.('未能读取思源行高设置，本次使用窗口内的设置。')
      }finally{clearTimeout(timer)}
    },
    read(){
      if(initial==='compact'||initial==='standard')return initial
    },
    save(val,migration=false){
      const ticket=++revision
      tail=tail.then(async()=>{
        if(disposed)return
        const app=siyuan.ws?.app?.appId
        if(!app||siyuan.config.readonly||siyuan.isPublish){
          if(migration)return
          throw Error('local storage unavailable')
        }
        if(migration&&(!loaded||initial!=null||siyuan.storage?.[key]!=null))return
        await request('/api/storage/setLocalStorageVal',{app,key,val})
        // Only the host may update its cross-window cache. A late receipt
        // must not overwrite a newer preference from another renderer.
        if(!disposed)initial=val
      }).catch(()=>{
        if(!disposed&&ticket===revision)notify?.('行高未保存到思源工作空间，重新打开后请核对。')
      })
      return tail
    },
    dispose(){disposed=true}
  }
}
function createPreferences(workspace,io,notify,preview=false,density,choices){
  const keyFor=workspace=>preview?'two-nav-horizontal-v3':'siyuan-two-navigator/layout-v2/'+encodeURIComponent(workspace)
  let key=keyFor(workspace),raw,warned=false,dialog
  try{
    if(workspace===null)throw Error('No workspace identity')
    io??=window.localStorage
    const saved=io.getItem(key)
    raw=saved?JSON.parse(saved):{layout:JSON.parse(io.getItem(preview?'two-nav-horizontal-v2':'siyuan-two-navigator/layout-v1')||'{}')}
  }catch{}
  // A legacy title sort is a display preference, never a native write.
  const legacySort=optionsFor(raw?.options).sort
  const initialOptions=optionsFor(raw?.options)
  if(!preview)initialOptions.sort=optionsFor({sort:raw?.options?.displaySort}).sort
  if(preview)density=undefined
  const savedDensity=density?.read()
  if(savedDensity)initialOptions.density=savedDensity
  else if(raw?.options?.density==='compact')density?.save('compact',true)
  const listeners=new Set()
  const store={
    choices,options:initialOptions,layout:raw?.layout||{},listeners,
    bindWorkspace(next){
      if(workspace||preview||!next)return
      workspace=next
      key=keyFor(next)
      try{io??=window.localStorage}catch{}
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
      if(!preview&&store.options.sort!=='native')store.apply({...store.options,sort:'native'})
    },
    apply(value,intent){
      const previous=store.options
      store.options=optionsFor(value)
      const changed=new Set(Object.keys(store.options).filter(k=>previous[k]!==store.options[k]))
      const redraw=changed.size>0
      if(intent==='density')changed.add('density')
      if(intent==='reset'||value&&Object.keys(value).length===0)Object.keys(store.options).forEach(k=>changed.add(k))
      store.save(store.layout,changed)
      if(changed.has('density'))density?.save(store.options.density)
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
        (preview?'':'<small>标题排序只改变双栏显示。用中栏按钮打开思源菜单选择排序，会恢复跟随思源，并改变原生树中当前目录的子项顺序。</small>')+
        Object.entries(fields).map(([name,title])=>'<label><input type="checkbox" name="'+name+'">'+title+'</label>').join('')+
        '<small>这里的选项只影响本机的 Two Navigator。搜索结果和标题排序下暂停笔记拖拽。关闭记忆并保存会清除对应记录。</small>'+
        '<div class="two-nav-actions"><button>恢复默认</button><button>取消</button><button class="primary">保存</button></div>'
      const depth=box.querySelector('input[name="depth"]')
      const sort=box.querySelector('select'),inputs=[...box.querySelectorAll('input[type="checkbox"]')]
      if(depth)depth.value=String(choices.depth)
      let resetDensity=false
      function fill(opts){if(sort)sort.value=opts.sort;for(const input of inputs)input.checked=opts[input.name]}
      fill(store.options)
      const [reset,cancel,save]=box.querySelectorAll('button')
      reset.onclick=()=>{resetDensity=true;fill(optionsFor());if(depth)depth.value=String(choices.defaultDepth)}
      cancel.onclick=()=>box.close()
      save.onclick=()=>{
        if(depth){
          const value=depth.valueAsNumber
          if(!depth.reportValidity()||!Number.isSafeInteger(value)||value<0){
            notify?.('目录层级应为非负整数。')
            return
          }
          if(value!==choices.depth&&!store.changeDepth(value))return
        }
        const value={sort:sort?.value,density:resetDensity?'standard':store.options.density}
        for(const input of inputs)value[input.name]=input.checked
        box.close()
        store.apply(value,resetDensity?'reset':undefined)
      }
      box.onclose=()=>box.remove()
      document.body.append(box)
      box.showModal()
    },
    dispose(){choices?.dispose();density?.dispose();dialog?.remove();listeners.clear()}
  }
  return store
}
function sortOptions(){
  return Object.entries(navigatorSorts).map(([key,title])=>'<option value="'+key+'">'+title+'</option>').join('')
}
module.exports={navigatorSorts,sortOptions,layoutScope,optionsFor,layoutFor,workspaceDensity,createPreferences}
