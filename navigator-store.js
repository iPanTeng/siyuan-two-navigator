// Navigator only. Change a named preference, never a snapshot of the entire file.
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const own=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key)
const ident=x=>typeof x==='string'&&/^\d{14}-[a-z0-9]{7}$/.test(x)
function equal(a,b){
  if(a===b)return true
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
  const keys=Object.keys(a)
  return keys.length===Object.keys(b).length&&keys.every(k=>own(b,k)&&equal(a[k],b[k]))
}
function writable(host){
  // SiYuan 3.9 may omit role on the desktop. Never infer access from a missing write flag.
  return host?.config?.readonly===false&&!host.isPublish&&[host,host.config].every(part=>
    !own(part,'role')||['admin','administrator'].includes(part.role))
}
function deadline(p,ms=3000){
  let timer
  return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('请求超时')),ms)})])
    .finally(()=>clearTimeout(timer))
}

// A filtered response, invalid document or permission error is not an absent file.
async function inspectFile(path,send=globalThis.fetch,active=()=>true){
  const post=(url,name)=>send('/api/file/'+url,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({path:name}),redirect:'error'})
  const res=await post('getFile',path)
  const data=await res.json()
  if(res.status===200&&object(data)&&!(own(data,'code')&&own(data,'msg')))return data
  if(res.status!==202||data?.code!==404)throw Error('文件读取失败')
  const cut=path.lastIndexOf('/'),name=path.slice(cut+1)
  if(!active())throw Error('核对已过期')
  const listing=await post('readDir',path.slice(0,cut)),body=await listing.json()
  if(listing.ok&&body?.code===0&&Array.isArray(body.data)&&body.data.every(f=>typeof f?.name==='string'&&f.name!==name))return undefined
  throw Error('不能确认文件缺失')
}

// Tokens are local only. A different tab, workspace or connection cannot inherit a queued action.
function createSession({win=globalThis.window,appId,canWrite,onRefresh=()=>{},onDisconnect=()=>{}}){
  const host=win?.siyuan,path=host?.config?.system?.workspaceDir,app=appId()
  let live=true,offline=false,networkDown=false,stamp=1,timer,socket=host?.ws?.ws
  const same=()=>live&&host===win?.siyuan&&path===host?.config?.system?.workspaceDir&&app===appId()
  const connected=()=>!networkDown&&!offline&&socket===host?.ws?.ws&&(socket?socket.readyState===1:!!path)
  const valid=(token=stamp)=>token===stamp&&same()&&connected()
  const writableNow=token=>valid(token)&&!!app&&canWrite()
  function disconnect(){
    if(!live||offline)return
    offline=true;stamp++;onDisconnect()
    if(socket&&!networkDown)timer=setTimeout(restore,750)
  }
  function restore(){
    if(!same()||networkDown)return
    clearTimeout(timer)
    const current=host?.ws?.ws
    if((current||socket)&&current?.readyState!==1){timer=setTimeout(restore,750);return}
    socket?.removeEventListener?.('close',disconnect)
    socket=current;socket?.addEventListener?.('close',disconnect)
    if(offline){stamp++;offline=false}
    onRefresh()
  }
  function focus(){
    if(!same())return
    if(!connected()){disconnect();restore()}
    else onRefresh()
  }
  socket?.addEventListener?.('close',disconnect)
  const hooks={focus,offline(){networkDown=true;clearTimeout(timer);disconnect()},
    online(){networkDown=false;focus()}}
  if(socket&&socket.readyState!==1){offline=true;timer=setTimeout(restore,750)}
  for(const [k,fn] of Object.entries(hooks))win?.addEventListener?.(k,fn)
  return {valid,editable:writableNow,token:()=>stamp,close(){
    live=false;stamp++;clearTimeout(timer)
    socket?.removeEventListener?.('close',disconnect)
    for(const [k,fn] of Object.entries(hooks))win?.removeEventListener?.(k,fn)
  }}
}

// A timeout releases the caller, never the key. Reconcile even after a failed receipt.
function createQueue(session,notify,writeMs=5000){
  const tails=new Map(),blocked=new Map(),jobs=new Set()
  let closed=false
  function run(keys,work,onTimeout){
    const token=session.token(),valid=()=>!closed&&session.valid(token)
    const status=state=>Object.fromEntries(keys.map(k=>[k,state]))
    if(!session.editable(token)||closed)return Promise.resolve(status('readonly'))
    if(keys.some(k=>blocked.has(k)))return Promise.resolve(status('unconfirmed'))
    const prior=keys.map(k=>tails.get(k)).filter(Boolean)
    const open=new Map(),outcome={}
    function finish(key,state){
      if(!open.has(key))return
      if(state)outcome[key]=state
      const {promise,release}=open.get(key)
      if(tails.get(key)===promise)tails.delete(key)
      open.delete(key);release()
    }
    const pending=Promise.all(prior).then(async()=>{
      if(!valid()||!session.editable(token))return status('readonly')
      // A prior write timed out while we were waiting. Never replay queued input.
      if(keys.some(k=>blocked.has(k)))return status('unconfirmed')
      const job=Promise.resolve().then(()=>valid()?work(token,valid,()=>!late&&valid()&&session.editable(token),finish):status('readonly')).catch(()=>status('failed'))
      jobs.add(job)
      let late=false
      const release=()=>{
        jobs.delete(job)
        if(late)for(const k of keys)if(blocked.get(k)===job)blocked.delete(k)
      }
      job.then(release)
      try{return await deadline(job,writeMs)}
      catch{
        late=true;for(const k of open.keys())blocked.set(k,job)
        if(valid()){notify('保存仍未确认，请等待核对结果。');onTimeout?.(valid)}
        job.then(result=>{
          if(valid())notify(Object.values(result).every(v=>v==='confirmed')?'已核实上次保存。':'请核对当前设置，未自动重试。')
        })
        return {...status('unconfirmed'),...outcome}
      }
    })
    for(const k of keys){
      let release
      const promise=new Promise(resolve=>{release=resolve})
      open.set(k,{promise,release});tails.set(k,promise)
    }
    pending.finally(()=>{for(const k of open.keys())finish(k)})
    return pending
  }
  return {run,settled:key=>blocked.get(key)||tails.get(key),busy:key=>tails.has(key)||blocked.has(key),async close(){
    closed=true
    await deadline(Promise.allSettled([...tails.values(),...jobs]),3500).catch(()=>{})
  }}
}
function createNavigatorStore({id,request,appId,canWrite,bus,notify=()=>{},validate,native=[],win=globalThis.window,
    verify=active=>inspectFile('/data/storage/local.json',undefined,active),writeMs,onDisconnect=()=>{}}){
  const root=id+'/preferences-v1/',names=new Set(native),cache=new Map(),bad=new Set(),seen=new Set(),listeners=new Set()
  const keyOf=k=>names.has(k)?k:root+k
  const local=k=>typeof k!=='string'?null:names.has(k)?k:k.startsWith(root)?k.slice(root.length):null
  const read=k=>cache.get(k)
  const api=(name,data={})=>request('/api/storage/'+name,data)
  const applied=new Map()
  let ready=false,stopped=false,serial=0,scheduled,all=false,knownFile=false
  const batch=new Set()
  const session=createSession({win,appId,canWrite,onRefresh:()=>schedule(),onDisconnect:()=>{ready=false;onDisconnect()}})
  const queue=createQueue(session,notify,writeMs)
  const valid=k=>ready&&session.valid()&&!bad.has(k)
  function publish(delta){
    if(delta.size)for(const fn of listeners)try{fn(delta)}catch{notify('显示更新失败，请重新打开面板。')}
  }

  // Independent keys can read concurrently. A late query cannot undo a newer result.
  async function refresh(keys){
    const token=session.token(),full=!keys,order=++serial
    const incoming=full?null:new Set(keys)
    const active=()=>session.valid(token)
    if(!active())throw Error('工作空间已断开')
    const raw=await deadline(full?api('getLocalStorage'):api('getLocalStorageVals',{keys:[...incoming].map(keyOf)}))
    if(!active()||!object(raw)||(!full&&[...incoming].some(k=>!own(raw,keyOf(k)))))throw Error('读取设置失败')
    const fields=full?new Set([...native,...cache.keys(),...bad]):incoming
    if(full)for(const k of Object.keys(raw)){
      const name=local(k)
      if(name!==null&&keyOf(name)===k)fields.add(name)
    }
    const delta=new Set(),missing=[],invalid=new Set(),present=new Set()
    if(Object.values(raw).some(v=>v!=null))knownFile=true
    for(const k of fields){
      const name=keyOf(k),value=raw[name]
      if(value!=null||full&&own(raw,name))present.add(k)
      if(value==null){
        if(seen.has(k)||present.has(k))invalid.add(k)
        else if(!full||bad.has(k))missing.push(k)
      }else if(!validate(k,value))invalid.add(k)
    }
    // Check new keys once per batch. Never use the raw file as a fallback store.
    if(missing.length||full&&!Object.keys(raw).length){
      try{
        const until=Date.now()+3000
        const file=await deadline(verify(()=>active()&&Date.now()<until))
        if(file===undefined&&knownFile||file!==undefined&&!object(file))throw Error('无法确认缺失')
        if(file)knownFile=true
        if(full&&!Object.keys(raw).length&&file&&Object.keys(file).some(k=>local(k)!==null))throw Error('设置读取不完整')
        for(const k of missing)if(file&&own(file,keyOf(k))){present.add(k);invalid.add(k)}
      }catch(e){
        if(full&&!Object.keys(raw).length)throw e
        for(const k of missing)invalid.add(k)
      }
    }
    if(!active())throw Error('读取已失效')
    let warned=false
    for(const k of fields){
      if(applied.get(k)>order)continue
      applied.set(k,order)
      if(present.has(k))seen.add(k)
      if(invalid.has(k)){
        if(!bad.has(k)){delta.add(k);warned=true}
        bad.add(k);continue
      }
      const value=raw[keyOf(k)]
      if(bad.delete(k))delta.add(k)
      if(value!=null&&!equal(value,read(k))){cache.set(k,value);delta.add(k)}
    }
    if(full)ready=true
    if(warned)notify('部分设置无法核实，已暂停该项保存。')
    publish(delta)
    return invalid
  }

  function schedule(keys){
    if(stopped)return
    if(!keys||!ready)all=true
    else for(const k of keys)batch.add(k)
    if(scheduled)return
    scheduled=setTimeout(()=>{
      scheduled=null
      const keys=all?undefined:[...batch]
      all=false;batch.clear()
      refresh(keys).catch(()=>{if(!stopped)notify('设置读取失败，保留当前显示。')})
    },60)
  }
  function event(e){
    const {cmd,data}=e?.detail||{}
    if(!['setLocalStorageVal','setLocalStorageVals','removeLocalStorageVal','removeLocalStorageVals'].includes(cmd))return
    const keys=[data?.key,...(Array.isArray(data?.keys)?data.keys:[]),...Object.keys(data?.keyVals||{})]
    const changed=keys.map(local).filter(k=>k!==null)
    if(changed.length)schedule(changed)
  }
  bus?.on('ws-main',event)
  function commit(changes,{dependencies=[],guard=()=>true,basis,lateResult,merge}={}){
    const entries=Object.entries(changes),keys=Object.keys(changes)
    if(!keys.length)return Promise.resolve({})
    const fallback=state=>Object.fromEntries(keys.map(k=>[k,state]))
    if(keys.length>1&&keys.some(queue.busy)){
      const free={},tasks=[],policy={dependencies,guard,basis,lateResult,merge}
      for(const [k,v] of entries){
        if(queue.busy(k))tasks.push(commit({[k]:v},policy))
        else free[k]=v
      }
      if(Object.keys(free).length)tasks.push(commit(free,policy))
      return Promise.all(tasks).then(parts=>Object.assign({},...parts))
    }
    if(!ready)return Promise.resolve(fallback('readonly'))
    let timedOut=false,dispatched=[]
    const work=async(token,active,canSend,finish)=>{
      const result=fallback('failed')
      await refresh([...keys,...dependencies])
      if(!canSend())return fallback('readonly')
      const pending=[]
      for(const [k,draft] of entries){
        const v=merge?merge(k,draft,read(k)):draft
        if(!valid(k)||!validate(k,v)||!guard(k))continue
        if(equal(read(k),v))result[k]='confirmed'
        else if(basis&&own(basis,k)&&!equal(read(k),basis[k]))result[k]='conflict'
        else pending.push([k,v])
      }
      const writing=new Set(pending.map(([k])=>k))
      for(const k of keys)if(!writing.has(k))finish(k,result[k])
      if(!pending.length)return result
      const keyVals=Object.fromEntries(pending.map(([k,v])=>[keyOf(k),v]))
      dispatched=pending.map(([k])=>k)
      let error=false
      try{await api('setLocalStorageVals',{app:appId(),keyVals})}catch{error=true}
      for(const [k] of pending)result[k]='unconfirmed'
      if(!active())return result
      try{await refresh(pending.map(([k])=>k))}catch{return result}
      if(!active())return result
      for(const [k,v] of pending)if(valid(k))
        result[k]=equal(read(k),v)?'confirmed':error?'failed':'unconfirmed'
      return result
    }
    return queue.run(keys,async(...args)=>{
      let result
      try{return result=await work(...args)}
      finally{
        if(timedOut&&args[1]())lateResult?.(result||fallback('failed'))
      }
    },active=>{
      timedOut=true
      // This check is independent of the unfinished write. The lock stays
      // with that request even when the value is already visible.
      if(!dispatched.length)return
      void refresh(dispatched).then(()=>{
        if(!active())return
        const confirmed=dispatched.filter(k=>valid(k)&&equal(read(k),changes[k]))
        if(confirmed.length){
          lateResult?.(Object.fromEntries(confirmed.map(k=>[k,'confirmed'])))
          notify('已核实当前值，仍在等待写入回执。')
        }
      }).catch(()=>{if(active())notify('未能核实写入，请重开思源后检查。')})
    })
  }
  function saveChanged(changes,basis,options={}){
    return commit(changes,{...options,basis})
  }
  function close(){
    stopped=true;ready=false;session.close()
    clearTimeout(scheduled);listeners.clear();bus?.off('ws-main',event)
    return queue.close()
  }
  return {load:()=>refresh(),refresh,read,keys:()=>cache.keys(),commit,saveChanged,valid,settled:queue.settled,busy:queue.busy,session:session.token,
    editable:session.editable,available:()=>ready&&session.editable(),subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn)},close}
}
module.exports={createNavigatorStore,inspectFile,ident,equal,object,writable,deadline}
