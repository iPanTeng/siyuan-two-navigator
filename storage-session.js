// Renderer only. Inlined into each independent package during the build.
const own=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key)
const ident=x=>typeof x==='string'&&/^\d{14}-[a-z0-9]{7}$/.test(x)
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

// Tokens are local only. A different tab, workspace or connection cannot inherit a queued action.
function createSession({win=globalThis.window,appId,canWrite,onRefresh=()=>{},onDisconnect=()=>{}}){
  const host=win?.siyuan,path=host?.config?.system?.workspaceDir,app=appId()
  let live=true,offline=false,networkDown=false,stamp=1,timer,socket=host?.ws?.ws
  const same=()=>live&&host===win?.siyuan&&path===host?.config?.system?.workspaceDir&&app===appId()
  const connected=()=>!networkDown&&!offline&&socket===host?.ws?.ws&&(socket?socket.readyState===1:!!path)
  // During sleep the renderer's monotonic clock can pause while the kernel's
  // wall clock advances. Invalidate old actions before issuing a new token.
  const offset=()=>Date.now()-performance.now()
  let anchor=offset()
  function token(){
    const now=offset()
    if(same()&&Math.abs(now-anchor)>1000){
      anchor=now
      if(connected()){
        stamp++
        onDisconnect()
        onRefresh()
      }
    }
    return stamp
  }
  function valid(origin){
    const current=token()
    return (origin===undefined||origin===current)&&same()&&connected()
  }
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
    if(offline){stamp++;offline=false;anchor=offset()}
    onRefresh()
  }
  function focus(){
    if(!same())return
    if(!connected()){disconnect();restore()}
    else if(valid(stamp))onRefresh()
  }
  socket?.addEventListener?.('close',disconnect)
  const hooks={focus,offline(){if(socket&&connected())return;networkDown=true;clearTimeout(timer);disconnect()},
    online(){networkDown=false;focus()}}
  if(socket&&socket.readyState!==1){offline=true;timer=setTimeout(restore,750)}
  for(const [k,fn] of Object.entries(hooks))win?.addEventListener?.(k,fn)
  return {valid,editable:writableNow,token,close(){
    live=false;stamp++;clearTimeout(timer)
    socket?.removeEventListener?.('close',disconnect)
    for(const [k,fn] of Object.entries(hooks))win?.removeEventListener?.(k,fn)
  }}
}

module.exports={own,ident,writable,deadline,createSession}
