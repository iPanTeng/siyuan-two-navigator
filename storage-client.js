const {writable,deadline,createSession}=require('./storage-session')
function createClient(plugin,version,notify){
 const rpc=plugin.kernel?.rpc,cache=new Map(),faults=new Set(),listeners=new Set()
 const dirty=new Set(),serial=new Map(),known=new Set()
 const appId=()=>window.siyuan.ws?.app?.appId
 let hello,peer,closed=false,timer,running=false
 const session=createSession({appId,canWrite:()=>writable(window.siyuan),
   onRefresh:()=>schedule(),onDisconnect:disconnect})
 function disconnect(){
   const old=peer
   peer=hello=null
   if(old)rpc.call.j1Storage(JSON.stringify({...old,action:'close',until:old.time+performance.now()-old.start+5000})).catch(()=>{})
 }
 async function call(action,group,changes){
   const token=session.token(),app=appId(),start=performance.now()
   if(!rpc||!session.valid(token)||action==='save'&&!session.editable(token))throw Error('不可写')
   if(!hello){
     if(action==='save')throw Error('请核对最新设置')
     hello=rpc.call.j1Storage(JSON.stringify({action:'open',app,version})).then(r=>{
       if(!session.valid(token)||!r?.session||r.version!==version||r.name!==plugin.name)throw Error('内核连接失效')
       return peer={...r,app,start:performance.now()}
     }).catch(e=>{if(session.valid(token))hello=null;throw e})
   }
   const remote=await hello
   if(remote!==peer||!session.valid(token)||performance.now()-start>=5000)throw Error('会话失效')
   const until=Math.floor(remote.time+start-remote.start+5000)
   const result=await rpc.call.j1Storage(JSON.stringify({action,session:peer.session,until,version,app,group,changes,writable:session.editable(token)}))
   if(!session.valid(token)||remote!==peer||!result?.state)throw Error('结果未确认')
   return result
 }
 function publish(g,value,external){
   const was=cache.get(g),recovering=faults.has(g)
   cache.set(g,value);faults.delete(g)
   if(recovering||JSON.stringify(was)!==JSON.stringify(value))for(const fn of listeners)fn(g,value,external,was)
 }
 async function read(g){
   known.add(g)
   const mark={};serial.set(g,mark)
   try{
     const r=await deadline(call('read',g),5000)
     if(serial.get(g)!==mark||closed)return
     if(!['ok','missing'].includes(r.state))throw Error('无法读取')
     publish(g,r.value,true)
     return r.state
   }catch{
     if(!closed&&serial.get(g)===mark){
       if(!faults.has(g))notify('未能读取设置（'+g+'），已保护原数据。')
       faults.add(g)
     }
   }
 }
 async function save(g,patch,base=cache.get(g)){
   if(closed||faults.has(g)||!cache.has(g))throw Error('数据尚未核实，未保存。')
   const mark={};serial.set(g,mark)
   let result
   try{result=await deadline(call('save',g,{base,patch}),5000)}
   catch{result={state:'unknown'}}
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
       await Promise.all(list.map(read))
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
 return {read,save,editable:session.editable,token:session.token,get:g=>cache.get(g)||{},ok:g=>cache.has(g)&&!faults.has(g),schedule,listeners,
   close(){closed=true;clearTimeout(timer);rpc?.unbind('j1Changed',schedule);disconnect();session.close();listeners.clear()}}
}
module.exports={createClient}
