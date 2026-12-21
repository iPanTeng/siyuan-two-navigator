const {native}=require('./workspace-settings')
const keys={depth:native[1],welcomeSeen:native[2],skipPlacementConfirm:native[3]}
function workspaceChoices(db,defaultDepth,notify){
  let disposed=false,denySkip=false
  const skip=keys.skipPlacementConfirm
  return {
    get depth(){return db.read(keys.depth)??defaultDepth},
    get defaultDepth(){return defaultDepth},
    get welcomeSeen(){return db.read(keys.welcomeSeen)===true},
    get skipPlacementConfirm(){return !denySkip&&db.valid(skip)&&!db.busy(skip)&&db.read(skip)===true},
    async set(name,value,snapshot){
      if(disposed||!Object.hasOwn(keys,name))return false
      const key=keys[name]
      if(key===skip)denySkip=true
      const complete=result=>{
        if(disposed||!snapshot||snapshot.session!==db.session())return
        if(['confirmed','conflict'].includes(result[key])){
          snapshot.depth=this.depth
          snapshot.basis[key]=db.read(key)
          snapshot.accept?.('depth',value,result[key])
        }
      }
      const result=await db.saveChanged({[key]:value},snapshot?.basis||{[key]:db.read(key)},{lateResult:complete})
      complete(result)
      if(disposed)return false
      if(result[key]!=='confirmed'){
        notify?.(({depth:'目录层级',welcomeSeen:'引导偏好',skipPlacementConfirm:'换栏免确认'})[name]+'未确认保存，请核对最新设置。')
        return false
      }
      if(key===skip)denySkip=false
      return true
    },
    async confirmSkip(){
      if(disposed||!this.skipPlacementConfirm)return false
      try{
        await db.refresh([skip])
        return !disposed&&db.available()&&this.skipPlacementConfirm
      }catch{return false}
    },
    dispose(){disposed=true}
  }
}
module.exports={workspaceChoices}
