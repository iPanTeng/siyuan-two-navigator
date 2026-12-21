const {equal,object,ident}=require('./navigator-store')
const id='siyuan-two-navigator'
const own=(obj,k)=>Object.prototype.hasOwnProperty.call(obj,k)
const isSlot=x=>typeof x==='string'&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(x)
const options=['purpleSelection','showMore','showAdd','auto','nested','rememberTree','rememberWidth','rememberScroll','displaySort','replayWelcome']
const groups={tree:'rememberTree',width:'rememberWidth',scroll:'rememberScroll'}
const validHex=x=>typeof x==='string'&&/^#[a-f\d]{6}$/i.test(x)
const validId=x=>typeof x==='string'&&/^[\w-]{1,128}$/.test(x)
const fields=(o,names)=>object(o)&&Object.keys(o).every(k=>names.includes(k))
const offset=n=>Number.isFinite(n)&&n>=0&&n<=1e8
function newSlot(){
 if(crypto.randomUUID)return crypto.randomUUID()
 const bytes=crypto.getRandomValues(new Uint8Array(16))
 bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128
 return [...bytes].map((b,i)=>([4,6,8,10].includes(i)?'-':'')+b.toString(16).padStart(2,'0')).join('')
}
function validLayout(group,field,value){
 if(group==='tree')return field==='dir'?validId(value):field==='expanded'&&Array.isArray(value)&&value.every(validId)
 if(group==='width')return field==='hidden'?['','left','right'].includes(value):
   ['ratio','end'].includes(field)&&Number.isFinite(value)&&value>0&&value<=1
 if(group!=='scroll')return false
 if(field==='left')return offset(value)
 return field==='positions'&&Array.isArray(value)&&value.length<=100&&value.every(p=>
   Array.isArray(p)&&p.length===2&&validId(p[0])&&offset(p[1]))
}
const densityKey=id+'-density-v1'
const native=[densityKey,...['depth','welcomeSeen','skipPlacementConfirm'].map(k=>id+'-navigation-v1-'+k)]
const groupFields={tree:['dir','expanded'],width:['ratio','end','hidden'],scroll:['left','positions']}
const name=k=>k==='displaySort'?'sort':k
const opt=k=>'option/'+k
const memory=k=>Object.values(groups).includes(k)

function validate(key,v){
  if(key===densityKey)return ['compact','standard'].includes(v)
  if(key===native[1])return Number.isSafeInteger(v)&&v>=0
  if(native.includes(key))return typeof v==='boolean'
  if(key==='shortcuts')return Array.isArray(v)&&v.every(validId)&&new Set(v).size===v.length
  if(key==='recent/icons'||key==='recent/colors')return Array.isArray(v)&&v.length<=10&&new Set(v).size===v.length&&
    v.every(key.endsWith('colors')?validHex:x=>typeof x==='string'&&x.length>0&&x.length<=2048)
  const [kind,a,b,c,...extra]=key.split('/')
  if(kind==='look'&&!extra.length&&['book','doc'].includes(a)&&ident(b)){
    if(c==='text')return v===''||validHex(v)
    return c==='background'&&fields(v,['background','backgroundOpacity'])&&
      (!Object.keys(v).length||validHex(v.background)&&Number.isInteger(v.backgroundOpacity)&&v.backgroundOpacity>=0&&v.backgroundOpacity<=100)
  }
  if(kind==='option'&&b===undefined&&options.includes(a)){
    if(memory(a))return fields(v,['enabled','slot'])&&(v.enabled===false&&!own(v,'slot')||v.enabled===true&&isSlot(v.slot))
    return a==='displaySort'?['native','asc','desc'].includes(v):typeof v==='boolean'
  }
  return kind==='layout'&&own(groups,a)&&!extra.length&&(b==='initial'||isSlot(b))&&validLayout(a,c,v)
}
function lookChanges(key,original,draft,explicit=new Set()){
  const changes={}
  if(draft.color!==original.color||explicit.has('color'))changes[key+'/text']=draft.color
  if(draft.background!==original.background||draft.backgroundOpacity!==original.backgroundOpacity||explicit.has('background'))
    changes[key+'/background']=draft.background?{background:draft.background,backgroundOpacity:draft.backgroundOpacity??100}:{}
  return changes
}
function attachSettings(db,prefs,defaults,filter,notify){
  let stopped=false,current={}
  prefs.generation=g=>{
    const option=opt(groups[g]),state=db.read(option)
    return db.valid(option)&&state?.enabled!==false?'layout/'+g+'/'+(state?.slot||'initial'):null
  }
  const pending=new Map()
  const latest=key=>pending.get(key)?.value??db.read(key)
  const switching=g=>db.busy(opt(groups[g]))
  prefs.capture=g=>{
    const key=switching(g)?null:prefs.generation(g)
    return {key,session:db.session(),before:Object.fromEntries(groupFields[g].map(f=>[f,latest(key+'/'+f)]))}
  }
  function positionsAfter(before,edits){
    const rows=new Map(before||[])
    for(const [id,top] of edits){rows.delete(id);rows.set(id,top)}
    return [...rows].slice(-100)
  }
  function readLayout(){
    const layout={}
    for(const [group,names] of Object.entries(groupFields)){
      const base=prefs.generation(group)
      if(!base)continue
      for(const field of names){
        const v=db.read(base+'/'+field)
        if(v!==undefined)layout[field]=v
      }
    }
    prefs.layout=layout
  }
  function sync(){
    if(stopped)return
    const previous=prefs.options,raw={density:db.read(densityKey)}
    for(const k of options){
      const v=db.read(opt(k))
      raw[name(k)]=memory(k)?v?.enabled:v
    }
    prefs.options=defaults(raw)
    readLayout()
    const changed=Object.keys(groups).filter(g=>current[g]!==prefs.generation(g))
    for(const g of Object.keys(groups))current[g]=prefs.generation(g)
    if(changed.length||!equal(previous,prefs.options))for(const fn of prefs.listeners)fn(previous,changed)
  }
  sync()
  const off=db.subscribe(keys=>{
    if([...keys].some(k=>k.startsWith('option/')||k===densityKey))sync()
    else if([...keys].some(k=>k.startsWith('layout/')))readLayout()
    prefs.updateDialog?.()
  })
  const dispose=prefs.dispose
  prefs.dispose=()=>{stopped=true;off();dispose()}
  prefs.bindWorkspace=()=>{}
  // The view supplies exactly the affected fields. Apply set/list edits to
  // the latest value, never copy the rest of a window's old layout.
  prefs.save=async(data,_,dirty=[],started={},patch={})=>{
    if(stopped)return false
    const changes={},owners=new Map(),basis={}
    for(const group of dirty){
      const base=prefs.generation(group),start=started[group]
      if(!base||switching(group)||own(started,group)&&(object(start)?start.key!==base||start.session!==db.session():start!==base))continue
      for(const field of groupFields[group]){
        if(!own(data,field)||data[field]===undefined)continue
        const key=base+'/'+field
        changes[key]=data[field]
        owners.set(key,group)
        basis[key]=start?.before?start.before[field]:latest(key)
      }
    }
    if(!owners.size)return true
    const ticket={}
    for(const [key,value] of Object.entries(changes))pending.set(key,{
      ticket,value:key.endsWith('/positions')?positionsAfter(basis[key],value):value
    })
    const result=await db.commit(changes,{
      dependencies:[...new Set([...owners.values()].map(g=>opt(groups[g])))],
      guard:key=>{
        const group=owners.get(key),current=db.read(key)
        if(stopped||switching(group)||!key.startsWith(prefs.generation(group)+'/'))return false
        if(key.endsWith('/positions')){
          const before=new Map(basis[key]||[]),now=new Map(current||[])
          return changes[key].every(([id,top])=>now.get(id)===before.get(id)||now.get(id)===top)
        }
        if(key.endsWith('/expanded')&&patch.expanded)return basis[key]!==undefined||current===undefined
        return equal(current,basis[key])||equal(current,changes[key])
      },
      merge(key,value,latest){
        if(key.endsWith('/positions'))return positionsAfter(latest,value)
        if(key.endsWith('/expanded')&&patch.expanded){
          const next=new Set(latest||[]),after=new Set(value),before=new Set(patch.expanded)
          for(const id of before)if(!after.has(id))next.delete(id)
          for(const id of after)if(!before.has(id))next.add(id)
          return [...next]
        }
        return value
      }
    })
    for(const key of owners.keys())if(pending.get(key)?.ticket===ticket)pending.delete(key)
    const ok=Object.values(result).every(v=>v==='confirmed')
    if(!ok&&!stopped)notify?.('布局未确认保存，保留当前显示。')
    return ok
  }
  const keys=[...options.map(opt),densityKey,native[1]]
  prefs.editKeys=keys
  prefs.keyFor=field=>field==='depth'?native[1]:field==='density'?densityKey:opt(field==='sort'?'displaySort':field)
  prefs.snapshot=()=>({session:db.session(),values:{...prefs.options},depth:prefs.choices?.depth,
    basis:Object.fromEntries(keys.map(k=>[k,db.read(k)])),reset:new Set()})
  let lastDensity
  prefs.apply=async(value,intent,snapshot=prefs.snapshot())=>{
    if(stopped)return false
    if(snapshot.session!==db.session()){notify?.("连接已变化，请重新打开设置。");return false}
    const next=defaults(value),changes={},fields={}
    const reset=intent==='reset'||!Object.keys(value).length
    for(const k of [...options,'density']){
      const field=name(k),v=next[field],key=k==='density'?densityKey:opt(k)
      if(!(reset&&!snapshot.reset.has(key))&&(!own(value,field)||v===snapshot.values[field])&&!(intent==='density'&&k==='density'))continue
      changes[key]=memory(k)?(v?{enabled:true,slot:newSlot()}:{enabled:false}):v
      fields[key]=field
    }
    const submitted={...changes}
    function settle(result){
      if(stopped||snapshot.session!==db.session())return
      for(const [key,state] of Object.entries(result)){
        if(state!=='confirmed'&&state!=='conflict')continue
        const field=fields[key]
        snapshot.values[field]=next[field]
        snapshot.basis[key]=submitted[key]
        if(reset)snapshot.reset.add(key)
        snapshot.accept?.(field,next[field],state)
      }
    }
    // Consecutive explicit menu choices in this window build on the
    // preceding target. A reset or a peer's edit gets no such exemption.
    const basis={...snapshot.basis}
    let ticket
    if(intent==='density'){
      if(lastDensity?.session===snapshot.session&&db.busy(densityKey)&&
          equal(lastDensity.original,basis[densityKey]))basis[densityKey]=lastDensity.target
      ticket=lastDensity={session:snapshot.session,original:snapshot.basis[densityKey],target:changes[densityKey]}
    }
    let result
    try{result=await db.saveChanged(changes,basis,{lateResult:settle})}
    finally{if(ticket&&lastDensity===ticket)lastDensity=undefined}
    if(stopped||snapshot.session!==db.session())return false
    settle(result)
    const ok=Object.values(result).every(v=>v==='confirmed')
    if(!ok)notify?.(Object.values(result).includes('conflict')?'其他窗口已修改，请核对最新设置后重选。':'部分设置未确认，已保存的选项不会重复提交。')
    return ok
  }
}
module.exports={attachSettings,validate,native,id,densityKey,lookChanges}
