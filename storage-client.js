const {writable,deadline,createSession}=require('./storage-session')
function createClient(plugin,version,notify){
 const rpc=plugin.kernel?.rpc,cache=new Map(),faults=new Set(),listeners=new Set()
 const dirty=new Set(),serial=new Map(),known=new Set(),reading=new Map()
 const draining=new Set()
 const appId=()=>window.siyuan.ws?.app?.appId
 let hello,peer,closed=false,timer,running=false
 const session=createSession({appId,canWrite:()=>writable(window.siyuan),
   onRefresh:()=>schedule(),onDisconnect:disconnect})
 function release(old){
   // Only cleanup may use elapsed wall time. Never extend a read/write deadline.
   const elapsed=Math.max(Date.now()-old.wall,performance.now()-old.start)
   rpc.call.j1Storage(JSON.stringify({action:'close',app:old.app,version,session:old.session,
     until:old.time+elapsed+5000})).catch(()=>{})
 }
 function finish(g,ok=false){
   const item=reading.get(g)
   if(!item)return
   reading.delete(g)
   item.resolve(ok)
 }
 function disconnect(retry=false){
   const old=peer
   peer=hello=null
   // A read retry may change peers within the same live session. Only
   // already-issued writes may finish on the old peer, under their own deadline.
   if(retry&&old?.writes)draining.add(old)
   else if(old)release(old)
   if(!retry){
     for(const g of reading.keys())finish(g)
     for(const remote of draining)release(remote)
     draining.clear()
   }
 }
 async function call(action,group,changes,start=performance.now()){
   const token=session.token(),app=appId()
   if(!rpc||!session.valid(token)||action==='save'&&!session.editable(token))throw Error('不可写')
   if(!hello){
     if(action==='save')throw Error('请核对最新设置')
     const opening=rpc.call.j1Storage(JSON.stringify({action:'open',app,version})).then(r=>{
       if(!r?.session||!Number.isFinite(r.time)||r.version!==version||r.name!==plugin.name)
         throw Object.assign(Error('内核身份或版本不符'),{identity:true})
       const next={...r,app,start:performance.now(),wall:Date.now(),writes:0}
       if(!session.valid(token)||opening!==hello){release(next);throw Error('内核连接失效')}
       return peer=next
     }).catch(e=>{if(hello===opening)hello=null;throw e})
     hello=opening
   }
   const remote=action==='save'?peer:await hello
   if(remote!==peer||!session.valid(token)||performance.now()-start>=5000)throw Error('会话失效')
   const until=Math.floor(remote.time+start-remote.start+5000)
   const result=await rpc.call.j1Storage(JSON.stringify({action,session:remote.session,until,version,app,group,changes,writable:session.editable(token)}))
   if(!session.valid(token)||!result?.state)throw Error('结果未确认')
   if(remote!==peer&&!(action==='save'&&draining.has(remote)))throw Error('结果未确认')
   return result
 }
 function publish(g,value,external){
   const was=cache.get(g),recovering=faults.has(g)
   cache.set(g,value);faults.delete(g)
   if(recovering||JSON.stringify(was)!==JSON.stringify(value))for(const fn of listeners)fn(g,value,external,was)
 }
 // One handshake per pass. A rejected RPC can be retried, a storage error
 // returned by the kernel cannot. A successful sibling is never reissued.
 function readAll(groups){
   const origin=session.token(),mark={},failed=[],states=new Map()
   // Both passes, including their handshakes, share one five-second deadline.
   const start=performance.now()
   let timer,expired=false
   const timeout=new Promise(resolve=>{
     timer=setTimeout(()=>{expired=true;resolve()},5000)
   })
   const timedOut=()=>expired||performance.now()-start>=5000
   const current=g=>!closed&&serial.get(g)===mark&&session.valid(origin)
   for(const g of groups){
     known.add(g);dirty.delete(g);serial.set(g,mark)
     finish(g)
     const item={mark}
     item.done=new Promise(resolve=>{item.resolve=resolve})
     reading.set(g,item)
   }
   function fail(g,reason){
     if(reading.get(g)?.mark===mark)finish(g)
     if(!faults.has(g))failed.push(g)
     faults.add(g)
     console.warn('['+plugin.name+'] 设置读取失败',g,reason)
   }
   async function run(){
     let list=groups
     for(let pass=0;pass<2&&list.length;pass++){
       const retry=[]
       let connection
       await Promise.all(list.map(async g=>{
         if(!current(g))return
         let r
         try{
           const request=call('read',g,undefined,start)
           connection=hello
           r=await Promise.race([request,timeout])
         }catch(e){
           if(!current(g))return
           if(!pass&&rpc&&!e?.identity)retry.push(g)
           else fail(g,e?.identity?'内核身份或版本不符':'连接失败或超时')
           return
         }
         if(!current(g))return
         if(timedOut())return fail(g,'读取超时')
         if(!['ok','missing'].includes(r.state))return fail(g,'内核未确认数据')
         try{publish(g,r.value,true);states.set(g,r.state)}
         catch{fail(g,'应用设置失败')}
         if(reading.get(g)?.mark===mark)finish(g,true)
       }))
       list=retry.filter(current)
       // Another group may have used up the remaining time before we can retry.
       if(list.length&&timedOut()){
         for(const g of list)fail(g,'读取超时')
         list=[]
       }
       // Abandon a hung open even after the last attempt. Its late response
       // cannot install a peer over a later connection.
       if(connection&&connection===hello&&(list.length||!peer))disconnect(true)
     }
     const report=failed.filter(g=>current(g)&&faults.has(g))
     if(report.length)notify(report.length===1?'未能读取设置（'+report[0]+'），已保护原数据。':
       '部分设置暂时无法读取，已保护原数据。')
     return states
   }
   return run().finally(()=>{
     clearTimeout(timer)
     for(const g of groups)if(reading.get(g)?.mark===mark)finish(g)
   })
 }
 async function read(g){return (await readAll([g])).get(g)}
 async function save(g,patch,base=cache.get(g)){
   const origin=session.token(),start=performance.now()
   if(!session.editable(origin))throw Error('当前不可写或连接已变化，未保存。')
   // A click may beat the debounced focus refresh. Verify before the first
   // write, keeping the original base for conflict detection. Never replay it.
   const pending=reading.get(g)?.done
   if(pending||(!peer&&cache.has(g)&&!faults.has(g))){
     let verified
     try{verified=await deadline(pending||hello||read(g),5000)}
     catch{throw Error('等待核实超时，未保存。')}
     if(!verified)throw Error('数据尚未核实，未保存。')
   }
   if(!session.editable(origin))throw Error('当前不可写或连接已变化，未保存。')
   if(!peer||faults.has(g)||!cache.has(g)||reading.has(g))throw Error('数据尚未核实，未保存。')
   const remaining=5000-(performance.now()-start)
   if(remaining<=0)throw Error('等待核实超时，未保存。')
   const mark={};serial.set(g,mark)
   const remote=peer
   remote.writes++
   let result
   try{result=await deadline(call('save',g,{base,patch},start),remaining)}
   catch{result={state:'unknown'}}
   finally{if(--remote.writes===0&&draining.delete(remote))release(remote)}
   if(closed)return false
   if(result.state==='saved'){
     if(serial.get(g)===mark)publish(g,result.value,false)
     else await read(g)
     return true
   }
   if(result.state==='conflict'){
     if(serial.get(g)===mark)publish(g,result.value,true)
     throw Error('设置已在其他窗口更改，请核对后重选。')
   }
   if(result.state==='unknown')schedule({group:g})
   throw Error(result.state==='failed'?'未保存，请检查权限或配置。':'保存结果未确认，请核对后重选。')
 }
 async function flush(){
   if(running||closed)return
   running=true
   try{
     while(dirty.size&&!closed){
       const list=[...dirty];dirty.clear()
       await readAll(list)
     }
   }finally{running=false}
 }
 function schedule(event){
   if(closed)return
   if(known.has(event?.group))dirty.add(event.group)
   else for(const g of known)dirty.add(g)
   clearTimeout(timer);timer=setTimeout(flush,50)
 }
 rpc?.bind('j1Changed',schedule)
 return {read,readAll,save,valid:session.valid,editable:session.editable,token:session.token,get:g=>cache.get(g)||{},ok:g=>cache.has(g)&&!faults.has(g),schedule,listeners,
   close(){closed=true;clearTimeout(timer);rpc?.unbind('j1Changed',schedule);disconnect();session.close();listeners.clear()}}
}
module.exports={createClient}
