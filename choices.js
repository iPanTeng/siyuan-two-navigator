// The kernel's workspace-local store survives a port change. No document data.
function workspaceChoices(siyuan,request,id,defaultDepth,notify){
  const values={depth:defaultDepth,welcomeSeen:false,skipPlacementConfirm:false}
  const key=name=>id+'-navigation-v1-'+name
  const valid=(name,v)=>name==='depth'?Number.isSafeInteger(v)&&v>=0:typeof v==='boolean'
  const queues=new Map(),uncertain=new Set()
  let disposed=false
  const warn=text=>{if(!disposed)notify(text)}
  return {
    get depth(){return values.depth},
    get defaultDepth(){return defaultDepth},
    get welcomeSeen(){return values.welcomeSeen},
    get skipPlacementConfirm(){return values.skipPlacementConfirm},
    async load(){
      let timer
      try{
        const data=await Promise.race([request('/api/storage/getLocalStorage',{}),
          new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),2500)})])
        if(!data||typeof data!=='object'||Array.isArray(data))throw Error('invalid')
        if(disposed)return
        for(const name of Object.keys(values)){
          const val=data[key(name)]
          if(val===undefined)continue
          if(valid(name,val))values[name]=val
          else warn('导航偏好格式异常，该项已按默认值显示。')
        }
      }catch{warn('未能读取导航偏好，本次使用默认设置。')}
      finally{clearTimeout(timer)}
    },
    set(name,val){
      if(disposed||!Object.hasOwn(values,name)||!valid(name,val))return Promise.resolve(false)
      const skip=name==='skipPlacementConfirm'
      if(!skip||!val)values[name]=val
      const tail=(queues.get(name)||Promise.resolve()).then(async()=>{
        if(disposed)return false
        const app=siyuan.ws?.app?.appId
        if(!app||siyuan.config.readonly||siyuan.isPublish||uncertain.has(name))throw Error('storage unavailable')
        let timer
        // After a timeout, do not race an in-flight write with a later one.
        const pending=Promise.resolve(request('/api/storage/setLocalStorageVal',{app,key:key(name),val}))
        pending.then(()=>uncertain.delete(name),()=>uncertain.delete(name))
        try{
          await Promise.race([pending,new Promise((_,reject)=>{
            timer=setTimeout(()=>{uncertain.add(name);reject(Error('timeout'))},5000)
          })])
          if(skip&&!disposed&&queues.get(name)===tail)values[name]=val
          return true
        }finally{clearTimeout(timer)}
      }).catch(()=>{
        warn(({depth:'目录层级',welcomeSeen:'引导偏好',skipPlacementConfirm:'不再提示'})[name]+'未能确认保存，重开后请核对。')
        if(skip)values[name]=false
        return false
      })
      queues.set(name,tail)
      return tail
    },
    dispose(){disposed=true}
  }
}
module.exports={workspaceChoices}
