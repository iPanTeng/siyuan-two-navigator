const {placementOf}=require('./document-tree')
const {moveSnapshot,planRestore,simulateMove,planHierarchy}=require('./hierarchy')
const {moveIndex}=require('./moves')
function createMoveHistory(now=Date.now,makeIndex=moveIndex,simulate=simulateMove){
  // A SQL item may still have its old path after a verified native move.
  // Track only path transitions for this writer, including moving children.
  // A hint cannot prove membership, order, or that a write succeeded.
  let recent=new Map()
  function stage(before,step){
    const after=makeIndex(simulate(before,step))
    const hints=new Map(recent),expires=now()+6500
    for(const root of step.ids){
      for(const id of [root,...before.descendants(root).map(x=>x[0])]){
        const from=before.location(before.byId.get(id)),to=after.location(after.byId.get(id))
        if(from.book===to.book&&from.path===to.path)continue
        const prior=recent.get(id)
        const old=prior?.book===from.book&&prior.path===from.path
          ?prior.old.filter(x=>x.expires>now()):[]
        old.push({book:from.book,path:from.path,expires})
        hints.set(id,{book:to.book,path:to.path,old})
      }
    }
    return {hints,expected:after}
  }
  function current(){
    for(const [id,hint] of recent)if(hint.old.every(x=>x.expires<=now()))recent.delete(id)
    return recent
  }
  return {stage,current,accept(hints){recent=hints}}
}

// A batch has one preflight/consent phase. After the first write, stop on any
// discrepancy. Only observations may be retried; never replay a mutation.
function createHierarchyWriter({request,readMoveScope,makeIndex=moveIndex,history,
  helpers={moveSnapshot,planHierarchy,simulateMove,planRestore}}){
  history??=createMoveHistory(Date.now,makeIndex,helpers.simulateMove)
  const same=(x,y)=>JSON.stringify(x)===JSON.stringify(y)
  const scopeKey=(state,plan)=>{
    const index=makeIndex(state.rows)
    const rules=plan.parents.map(id=>{
      const chain=[]
      for(let row=index.byId.get(id);row&&row.kind!=='book';row=index.byId.get(row.parentId)){
        chain.push(!!state.inherits?.has(row.id))
        if(chain.length>state.rows.length)throw Error('父链异常')
      }
      return [state.modes[id],chain]
    })
    return [helpers.moveSnapshot(index,plan),rules]
  }
  const order=(index,id)=>index.children(id).map(r=>r.id)
  const bodyFor=step=>({sourceIDs:step.ids,targetID:step.targetId,position:step.position,respectSort:true})
  const relative='/api/filetree/reorderDocs'
  async function preview(index,step){
    if(step.position==='inside')return null
    const result=await request(relative,{...bodyFor(step),preview:true})
    const loc=index.location(index.byId.get(step.parentId))
    if(typeof result?.changed!=='boolean'||typeof result.conflict!=='boolean'||
        result.changed&&(result.notebook!==loc.book||result.parentPath!==loc.path))
      throw Error('思源预检结果不完整或目标位置已变化')
    return result
  }
  function write(index,step){
    if(step.position!=='inside')return request(relative,{...bodyFor(step),removeSorts:!!step.removeSorts})
    const dest=index.location(index.byId.get(step.parentId))
    const fromPaths=step.ids.map(id=>index.location(index.byId.get(id)).path)
    return request('/api/filetree/moveDocs',{toNotebook:dest.book,toPath:dest.path,fromPaths})
  }
  function verify(before,after,plan,step,hasRemaining,expected){
    const a=makeIndex(before.rows),b=makeIndex(after.rows)
    const moving=new Set(step.ids),dest=step.parentId
    // Correct neighbours alone cannot prove that the native reset succeeded.
    if(step.removeSorts&&after.modes[dest]!==6)return false
    if(step.keepSort&&!same(scopeKey(before,plan)[1],scopeKey(after,plan)[1]))return false
    function sameEntry(x,y){
      // The saved placement must stay fixed. The visible pane must match the
      // prediction made before writing, including every unselected descendant.
      if(!x||!y||x.title!==y.title||expected.byId.get(x.id)?.kind!==y.kind||placementOf(x)!==placementOf(y))return false
      return y.sourceDepth===undefined||y.sourceDepth===b.location(y).path.split('/').length-1
    }
    const changedParents=new Set([dest,...step.ids.map(id=>a.byId.get(id).parentId)])
    const unaffected=xs=>xs.filter(id=>!moving.has(id))
    // Resetting a destination also changes the effective mode of groups
    // inheriting from it. Matching numbers alone cannot establish inheritance.
    function followsReset(parent){
      const prior=before.modes[dest]
      if(!step.removeSorts||after.modes[dest]!==6||!Number.isInteger(prior)||prior===6)return false
      for(let id=parent,n=0;id!==dest;n++){
        const from=a.byId.get(id),to=b.byId.get(id)
        if(n>=before.rows.length||!from?.parentId||from.parentId!==to?.parentId||
           !before.inherits?.has(id)||!after.inherits?.has(id)||
           before.modes[id]!==prior||after.modes[id]!==6)return false
        id=from.parentId
      }
      return true
    }
    for(const parent of plan.parents){
      const old=a.byId.get(parent),now=b.byId.get(parent)
      if(!sameEntry(old,now)||!same(a.location(old),b.location(now)))return false
      const src=order(a,parent),got=order(b,parent)
      const mode=after.modes[parent]
      if(!same(unaffected(src).sort(),unaffected(got).sort()))return false
      if(before.modes[parent]!==mode&&!followsReset(parent))return false
      // A new dynamic order can change the next indentation anchor. Never
      // adopt such a snapshot as the basis for a later precomputed write.
      if((mode===6||hasRemaining||!changedParents.has(parent))&&
        !same(unaffected(src),unaffected(got)))return false
      for(const id of got){
        const x=a.byId.get(id),y=b.byId.get(id)
        if(!sameEntry(x,y))return false
      }
    }
    for(const id of plan.roots){
      const x=a.byId.get(id),y=b.byId.get(id)
      if(!sameEntry(x,y)||y.parentId!==(moving.has(id)?dest:x.parentId))return false
      const children=idx=>idx.descendants(id).map(([k,p,,,rank])=>[k,p,rank])
      const prior=children(a)
      if(!same(prior,children(b))||prior.some(([k])=>!sameEntry(a.byId.get(k),b.byId.get(k))))return false
    }
    const got=order(b,dest)
    if(step.position!=='inside'){
      if(!same(got,order(expected,dest)))return false
    }else if(after.modes[dest]===6&&!same(got.filter(k=>moving.has(k)),step.ids))return false
    return true
  }
  // A restore can contain runs which are already adjacent to their anchor,
  // or become adjacent when an earlier run leaves. Verify locally before skipping.
  function inPlace(index,step){
    if(step.ids.some(id=>index.byId.get(id)?.parentId!==step.parentId))return false
    const list=order(index,step.parentId)
    const anchor=list.indexOf(step.targetId)
    const offset=step.position==='inside'?0:step.position==='before'?anchor-step.ids.length:anchor+1
    return step.ids.every((id,i)=>list[offset+i]===id)
  }
  function stillAtSource(start,latest,id,plan){
    const parent=start.byId.get(id).parentId
    const keep=k=>k===id||!plan.roots.includes(k)
    return same(order(start,parent).filter(keep),order(latest,parent).filter(keep))
  }
  function describe(index,plan){
    return plan.steps.map(step=>{
      const loc=id=>index.location(index.byId.get(id)).label
      return step.ids.map(loc).join('、')+' → '+loc(step.targetId)+
        ({before:' 之前',after:' 之后',inside:' 内'})[step.position]
    }).join('\n')
  }
  return async function relocate(rows,plan,guard,confirm,observe=guard){
    guard()
    const start=makeIndex(rows)
    const fresh=plan.restore?helpers.planRestore(plan.restore,start):helpers.planHierarchy(start,plan.intent)
    if(!fresh.allowed||!same(fresh,plan))throw Error('文档或位置已变化，请重新选择')
    let recent=history.current()
    const initial=await readMoveScope(plan,guard,recent)
    if(helpers.moveSnapshot(start,plan)!==scopeKey(initial,plan)[0]||
       plan.restore&&!same(plan.parents.map(k=>initial.modes[k]),plan.restore.modes))
      throw Error('目录、排序或选区已改变，请重新核对')
    const steps=[],previews=[],conflicts=new Map()
    for(const op of plan.steps){
      guard()
      const result=await preview(start,op)
      previews.push(result)
      if(result&&!result.changed&&!(plan.restore&&inPlace(start,op))){
        if(!plan.restore&&plan.steps.length===1)return {cancelled:true}
        throw Error('预检未能确认目标位置，请重选')
      }
      const step={...op}
      if(result?.conflict){
        if(plan.restore)throw Error('恢复原位置与当前排序冲突，已停止撤销')
        if(!conflicts.has(op.parentId))conflicts.set(op.parentId,[])
        conflicts.get(op.parentId).push(step)
      }
      steps.push(step)
    }
    // One decision per destination. Distinct anchors can share a sort setting.
    for(const [parentId,group] of conflicts){
      const keep=group.every(op=>op.ids.every(k=>start.byId.get(k).parentId!==parentId))
      guard()
      const answer=await confirm({type:'sort',keep,text:describe(start,{steps:group})})
      if(answer==='keep'&&keep){
        for(const step of group){step.position='inside';step.targetId=parentId;step.keepSort=true}
      }else if(answer==='remove'){
        for(const step of group)step.removeSorts=true
      }else return {cancelled:true}
    }
    guard()
    if(plan.cross&&await confirm({type:'cross',count:plan.roots.length,text:describe(start,{steps})})!=='ok')
      return {cancelled:true}

    // Check every original preview again after the last dialog, including
    // relative drops converted to "keep sorting". Nothing has been sent yet.
    for(const [i,op] of plan.steps.entries()){
      if(!previews[i])continue
      guard()
      const result=await preview(start,op)
      if(result.changed!==previews[i].changed||result.conflict!==previews[i].conflict)
        throw Error('确认期间排序预检已改变，已取消整批移动')
    }
    const sent=new Set(),done=new Set(),removed=new Set()
    let state=initial,diagnosticHints=recent
    try{
      for(const [i,step] of steps.entries()){
        guard()
        const current=await readMoveScope(plan,guard,recent)
        if(!same(scopeKey(current,plan),scopeKey(state,plan)))throw Error('确认期间目录已改变，已停止')
        const index=makeIndex(current.rows)
        if(plan.restore&&inPlace(index,step)){
          state=current
          continue
        }
        guard()
        const pre=await preview(index,plan.steps[i])
        // Only a verified change made by THIS batch can invalidate an old conflict.
        const resolved=step.removeSorts&&removed.has(step.parentId)&&current.modes[step.parentId]===6
        if(pre&&(!pre.changed||pre.conflict!==(!resolved&&previews[i].conflict)))
          throw Error('排序预检已改变，请重新操作')
        if(resolved)step.removeSorts=false
        guard()
        const {hints,expected}=history.stage(index,step)
        guard()
        diagnosticHints=hints
        step.ids.forEach(id=>sent.add(id))
        let lostResponse=false
        try{await write(index,step)}catch{lostResponse=true}
        let observed,indexLag=false
        // SiYuan 3.9 can still expose the previous SQL path 2+ seconds
        // after moveDocs succeeds. Extend only that readback, never a write.
        for(const ms of [0,160,420,600,750,900,1200,1600]){
          if(ms>420&&!indexLag)break
          indexLag=false
          if(ms)await new Promise(r=>setTimeout(r,ms))
          try{
            const next=await readMoveScope(plan,observe,hints)
            if(verify(current,next,plan,step,i+1<steps.length,expected)){observed=next;break}
          }catch(error){indexLag=error.code==='NAV_INDEX_LAG'}
        }
        if(!observed)throw Error('未能完整确认移动结果')
        if(step.removeSorts&&current.modes[step.parentId]!==6&&observed.modes[step.parentId]===6)
          removed.add(step.parentId)
        history.accept(hints)
        recent=hints
        state=observed
        step.ids.forEach(id=>done.add(id))
        if(lostResponse&&i+1<steps.length)throw Error('本组已到位，但写入响应异常')
      }
      if(!sent.size)return {cancelled:true}
      const updated=makeIndex(state.rows)
      const orders=plan.parents.map(id=>order(updated,id))
      if(plan.restore&&!same(plan.restore.orders,orders))throw Error('文档已移动，但未能核实原位置')
      const record=plan.restore?null:{
        id:plan.id,roots:plan.roots,ids:plan.ids,parents:plan.parents,
        deferredFolders:plan.roots.filter(id=>{
          const row=start.byId.get(id)
          return row.kind==='note'&&row.placement==='folder'
        }),
        orders:plan.parents.map(id=>order(start,id)),after:helpers.moveSnapshot(updated,plan),
        modes:plan.parents.map(k=>state.modes[k]),fromLabel:plan.fromLabel
      }
      return {rows:state.rows,record}
    }catch(error){
      if(!sent.size)throw error
      let latest,unchanged=false
      try{
        // A partial move can still have authoritative paths for individual
        // items. These hints are diagnostic only, never used to release a block.
        const observed=await readMoveScope(plan,observe,diagnosticHints)
        latest=makeIndex(observed.rows)
        unchanged=same(scopeKey(observed,plan),scopeKey(state,plan))
      }catch{}
      const issue=Error(error.message+'。已停止后续写入，请核对思源文档树。')
      issue.results=plan.roots.map(id=>{
        const src=start.location(start.byId.get(id))
        const dest=steps.find(s=>s.ids.includes(id))
        const actual=latest?.byId.get(id)
        const check=actual?latest.location(actual):null
        const status=!sent.has(id)?'未执行':!actual?'待核对':
          done.has(id)&&unchanged&&actual.parentId===dest.parentId&&(!plan.restore||same(order(latest,dest.parentId),plan.restore.orders[plan.parents.indexOf(dest.parentId)]))?'已到位':
          src.path===check.path&&src.book===check.book&&stillAtSource(start,latest,id,plan)?'仍在原处':
          actual.parentId===dest.parentId?'父级已到位，顺序待核对':'位置异常'
        return status+' · '+id+' · '+describe(start,{steps:[{...dest,ids:[id]}]})+(check?' · 实际 '+check.label:'')
      })
      throw issue
    }
  }
}
module.exports={createHierarchyWriter,createMoveHistory}
