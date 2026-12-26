const {placementOf,projectPlacement}=require('./document-tree')
// Resolve against the real tree. A visible row may skip ordinary document ancestors.
function dropZone(y,height){
  return y*5<height?'before':y*5>height*4?'after':'inside'
}
function uniqueRoots(index,ids){
  const picked=new Set(ids)
  return [...picked].map(id=>index.byId.get(id)).filter(row=>{
    let parent=row.parentId
    for(let n=0;parent;n++){
      if(n>=index.rows.length||!index.byId.has(parent))throw Error('父级路径异常')
      if(picked.has(parent))return false
      parent=index.byId.get(parent).parentId
    }
    return true
  }).sort((a,b)=>a.order-b.order).map(r=>r.id)
}
function moveTargetSafe(index,roots,targetId){
  let row=index.byId.get(targetId)
  for(let n=0;row&&n<=index.rows.length;n++){
    if(roots.includes(row.id))return false
    if(row.kind==='book')return true
    row=index.byId.get(row.parentId)
  }
  return false
}
function moveOutline(index,roots,ids,id,steps){
  const row=index.byId.get(id),parents=new Set(),books=new Set()
  for(const k of roots)parents.add(index.byId.get(k).parentId)
  let cross=false
  for(const step of steps){
    const {parentId}=step
    parents.add(parentId)
    const dest=index.location(index.byId.get(parentId))
    books.add(dest.book)
    for(const k of step.ids){
      const from=index.location(index.byId.get(k))
      books.add(from.book)
      if(from.book!==dest.book)cross=true
    }
  }
  return {allowed:true,id,kind:row.kind,ids,roots,steps,cross,parents:[...parents],books:[...books],
    fromLabel:index.location(row).label,action:{type:'hierarchy'}}
}
function planHierarchy(index,intent){
  const {ids,id,type,targetId,position}=intent
  const deny=reason=>({allowed:false,reason})
  const row=index.byId.get(id)
  if(!Array.isArray(ids)||!ids.includes(id)||!['note','folder'].includes(row?.kind)||
    ids.some(k=>index.byId.get(k)?.kind!==row.kind))return deny('请重新选择同一栏的条目')
  const roots=uniqueRoots(index,ids)
  const steps=[]
  function add(k,targetId,position){
    const target=index.byId.get(targetId)
    if(!target||!moveTargetSafe(index,roots,targetId))return false
    const parentId=position==='inside'?targetId:target.parentId
    if(row.kind==='folder'&&index.byId.get(parentId)?.kind==='note')return false
    if(!parentId||position==='inside'&&index.byId.get(k).parentId===parentId)return false
    let step=steps.find(x=>x.targetId===targetId&&x.position===position)
    if(!step){step={targetId,parentId,position,ids:[]};steps.push(step)}
    step.ids.push(k)
    return true
  }
  if(type==='drop'||type==='tab'){
    // A native tab identifies a single real document, regardless of which
    // pane currently projects it. Keep the pointer rules unchanged.
    const tab=type==='tab'
    if(tab&&ids.length!==1)return deny('只能移动来源页签所指的文档')
    const target=index.byId.get(targetId)
    if(!['before','after','inside'].includes(position)||!target||
       target.kind==='book'&&position!=='inside'||
       !tab&&target.kind!==row.kind&&!(position==='inside'&&(target.kind==='book'||row.kind==='note'&&target.kind==='folder')))
      return deny('请拖到同栏条目或文件夹中间')
    for(const k of roots)if(!add(k,targetId,position))return deny('位置未改变，或不能移入自身及后代')
  }else if(row.kind==='note'&&(type==='indent'||type==='outdent')){
    const picked=new Set(ids)
    for(const k of roots){
      const parent=index.byId.get(index.byId.get(k).parentId)
      if(type==='outdent'){
        if(parent.kind==='book'||!add(k,parent.id,'after'))return deny('已在笔记本根目录或上级不可用')
      }else{
        const peers=index.children(parent.id)
        const prev=peers.slice(0,peers.findIndex(x=>x.id===k)).reverse().find(x=>x.kind==='note'&&!picked.has(x.id))
        if(!prev||!add(k,prev.id,'inside'))return deny('上方没有可接收的同级笔记')
      }
    }
  }else return deny('无效的移动操作')
  const plan=moveOutline(index,roots,ids,id,steps)
  plan.intent={...intent,ids:ids.slice()}
  return plan
}

// Scope the proof to the affected sibling groups, ancestor chains and moving subtrees.
// Icons and absolute preorder offsets may legitimately change on another branch.
function moveSnapshot(index,plan){
  const info=r=>[r.id,r.parentId,r.kind,r.title,r.sortMode??null,placementOf(r),r.depthLimit??0]
  return JSON.stringify([
    plan.parents.map(id=>{
      const chain=[]
      for(let r=index.byId.get(id);r;r=index.byId.get(r.parentId)){
        if(chain.length>index.rows.length)throw Error('父链异常')
        chain.push(info(r))
      }
      if(chain.at(-1)?.[2]!=='book')throw Error('原目录已关闭或移除')
      return [chain,index.children(id).map(info)]
    }),
    plan.roots.map(id=>index.descendants(id).map(([k,,, ,position])=>[...info(index.byId.get(k)),position]))
  ])
}

// Predict the hierarchy, panes and relative order. Only a host read can prove the write.
function simulateMove(index,step,mode){
  const {ids,targetId,position,parentId}=step
  const moving=new Set(ids)
  const next=[]
  function walk(parent){
    const list=index.children(parent).filter(r=>!moving.has(r.id))
    if(parent===parentId){
      const at=position==='inside'?0:list.findIndex(r=>r.id===targetId)
      if(at<0)throw Error('目标已移走')
      const sortMode=mode??list[0]?.sortMode??6
      list.splice(at+(position==='after'?1:0),0,...ids.map(id=>({...index.byId.get(id),parentId,sortMode})))
      if(mode!=null)for(let i=0;i<list.length;i++)list[i]={...list[i],sortMode}
    }
    for(const row of list){
      next.push({...row,order:next.length})
      walk(row.id)
    }
  }
  for(const book of index.rows.filter(r=>r.kind==='book')){
    next.push({...book,order:next.length})
    walk(book.id)
  }
  if(next.length!==index.rows.length)throw Error('移动后的层级不完整')
  const limit=index.byId.get(ids[0])?.depthLimit
  if(limit===undefined)return next
  // Freeze legacy auto rows. Saved folder IDs follow their new ancestor chain.
  for(const r of next)if(r.kind!=='book'&&r.placement!=='folder')r.placement=r.kind
  return projectPlacement(next,0,limit===0)
}
// Restore contiguous runs against stable, unmoved siblings. Multiple disjoint
// runs cannot safely be restored by a single "move before" request.
function planRestore(record,index){
  const deny=reason=>({allowed:false,reason})
  try{
    if(moveSnapshot(index,record)!==record.after)return deny('文档位置或顺序已变化，无法撤销')
    const moved=new Set(record.roots),deferred=new Set(record.deferredFolders),steps=[]
    for(const [i,parentId] of record.parents.entries()){
      const original=record.orders[i]
      // 3.9.0 name, natural name, manual and creation order have stable keys.
      // For other modes a write can change the very key needed to undo it.
      if(original.length>1&&original.some(id=>moved.has(id))&&![0,1,4,5,6,9,10].includes(record.modes[i]))
        return deny('原目录按动态信息排序，无法保证恢复原顺序，未执行撤销')
      for(let j=0;j<original.length;){
        if(!moved.has(original[j])){j++;continue}
        const start=j
        while(j<original.length&&moved.has(original[j]))j++
        const ids=original.slice(start,j)
        const targetId=original[j]??original[start-1]??parentId
        const position=j<original.length?'before':start?'after':'inside'
        // Only undo a recorded temporary projection, never create a new one.
        if(index.byId.get(parentId)?.kind==='note'&&ids.some(id=>index.byId.get(id)?.kind==='folder'&&!deferred.has(id)))
          return deny('不能在笔记下恢复目录')
        if(!moveTargetSafe(index,record.roots,targetId))return deny('原位置已不可用，无法撤销')
        steps.push({ids,targetId,parentId,position})
      }
    }
    if(!steps.length||steps.flatMap(s=>s.ids).length!==moved.size)return deny('缺少原位置记录')
    const plan=moveOutline(index,record.roots,record.ids,record.id,steps)
    if(deferred.size)plan.kind='note'
    plan.parents=record.parents
    plan.restore=record
    return plan
  }catch{return deny('找不到原文档或目录，无法撤销')}
}
module.exports={moveTargetSafe,planHierarchy,dropZone,moveSnapshot,simulateMove,planRestore}
