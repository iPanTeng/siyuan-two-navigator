const {moveSnapshot,planRestore}=require('./hierarchy')
const {documentLocation,placementOf}=require('./document-tree')
// Work with the real document tree. Neither the collapsed view nor indentation
// in the folder pane is a reliable source of parent IDs.
const manualSort=6
function moveIndex(rows){
  const byId=new Map(),groups=new Map()
  for(const row of rows){
    if(byId.has(row.id))throw Error('文档 ID 重复，请刷新目录')
    byId.set(row.id,row)
    if(!groups.has(row.parentId))groups.set(row.parentId,[])
    groups.get(row.parentId).push(row)
  }
  for(const items of groups.values())items.sort((a,b)=>a.order-b.order)
  const children=id=>groups.get(id)??[]
  const location=row=>documentLocation(row,id=>byId.get(id))
  function descendants(id){
    const items=[],queue=[id]
    for(let i=0;i<queue.length;i++){
      for(const [position,child] of children(queue[i]).entries()){
        if(queue.length>rows.length)throw Error('文档层级异常')
        items.push([child.id,child.parentId,child.kind,child.sortMode,position,placementOf(child)])
        queue.push(child.id)
      }
    }
    return items.sort(([a],[b])=>a.localeCompare(b))
  }
  return {rows,byId,children,location,descendants}
}

// Once per gesture: cache sibling eligibility, not the result of a write check.
// A pointer crossing a row need not walk a descendant tree or build a plan.
function createSortHint({byId,children},id){
  const item=byId.get(id),parent=byId.get(item?.parentId)
  const siblings=children(parent?.id)
  const manual=siblings.every(r=>r.sortMode===manualSort)
  const peers=siblings.filter(r=>r.kind===item?.kind)
  const rank=peers.indexOf(item)
  const block=reason=>({allowed:false,reason})
  return action=>{
    if(!parent||!['note','folder'].includes(item?.kind))return block('请选择笔记或文件夹')
    if(action?.type!=='sort')return block('仅支持同级排序')
    const anchor=byId.get(action.targetId)
    if(!anchor||anchor.parentId!==parent.id||anchor.kind!==item.kind)
      return block('只能拖到同一父项下的同类条目')
    if(item.kind==='folder'&&parent.kind==='note')return block('跨级显示的文件夹不能直接排序')
    if(!manual)return block('此层未使用自定义排序，请先在思源文档树中选择「排序 → 自定义排序」。')
    if(anchor===item||!['before','after'].includes(action.position)||
      anchor===peers[rank+(action.position==='before'?1:-1)])return block('位置未改变')
    return {allowed:true}
  }
}

function planChange(rows,id,action,index=moveIndex(rows)){
  const hint=createSortHint(index,id)(action)
  if(!hint.allowed)return hint
  const {byId,children,location,descendants}=index
  const item=byId.get(id),parent=byId.get(item.parentId),anchor=byId.get(action.targetId)
  const from=location(item),siblings=children(parent.id)
  const peers=siblings.filter(r=>r.kind===item.kind&&r.id!==id).map(r=>r.id)
  peers.splice(peers.indexOf(anchor.id)+(action.position==='after'?1:0),0,id)
  let i=0
  const order=siblings.map(r=>r.kind===item.kind?peers[i++]:r.id)
  const start=siblings.indexOf(item),end=siblings.indexOf(anchor)
  const interval=siblings.slice(Math.min(start,end)+1,Math.max(start,end))
  const group={id:parent.id,root:parent.kind==='book',
    items:siblings.map(r=>[r.id,r.title,r.kind,r.sortMode,placementOf(r)])}
  return {allowed:true,id,kind:item.kind,action:{...action},book:from.book,fromLabel:from.label,
    order,group,interval:interval.map(r=>[r.id,r.kind,placementOf(r)]),
    targets:[item,parent,anchor].map(r=>({id:r.id,title:r.title,kind:r.kind,placement:placementOf(r),...location(r)})),
    descendants:descendants(id)}
}

function verifyChange(rows,plan){
  const {byId,children,location,descendants}=moveIndex(rows)
  const item=byId.get(plan.id)
  if(!item||item.parentId!==plan.group.id||location(item).book!==plan.book||
      location(item).path!==plan.targets[0].path)return false
  const parent=byId.get(plan.group.id)
  if(!parent||parent.kind!==plan.targets[1].kind||placementOf(parent)!==plan.targets[1].placement||location(item).label!==plan.fromLabel)return false
  const actual=children(plan.group.id)
  if(actual.length!==plan.order.length||actual.some((r,i)=>r.id!==plan.order[i]))return false
  for(const [id,title,kind,mode,placement] of plan.group.items){
    const row=byId.get(id)
    if(!row||row.title!==title||row.kind!==kind||placementOf(row)!==placement||row.sortMode!==mode)return false
  }
  return JSON.stringify(descendants(item.id))===JSON.stringify(plan.descendants)
}

function sortRequest(plan){
  // Use the sibling-only endpoint variant. A raced drop cannot turn into a move.
  // Send just the changed interval, in final order, even if it contains both kinds.
  const {order,group}=plan
  const changed=order.map((id,i)=>id!==group.items[i][0]?i:-1).filter(i=>i!==-1)
  const [targetID,...sourceIDs]=order.slice(changed[0],changed.at(-1)+1)
  return ['/api/filetree/reorderDocs',{sourceIDs,targetID,position:'after',respectSort:false}]
}

function createMoveService({readTree,readSortScope,checkTargets,request,canWrite,token,relocate}){
  let running=false
  async function commit(plan,confirmed=false,context){
    const origin=token?.()
    const read=(plan,after=false)=>readSortScope?readSortScope(plan,guard,after):readTree(plan.book)
    function guard(){
      if(!canWrite(origin))throw Error('当前只读或插件已停用')
    }
    if(!plan?.allowed||!confirmed)throw Error('未确认操作')
    if(running)throw Error('正在处理上一项操作')
    if(plan.action?.type==='hierarchy'&&relocate&&context){
      running=true
      try{
        return await relocate(context.rows,plan,()=>{
          guard()
          if(!context.current())throw Error('操作目标或选区已改变')
        },context.confirm,guard)
      }finally{running=false}
    }
    if(plan.action?.type!=='sort')throw Error('仅支持同级排序')
    running=true
    try{
      guard()
      const rows=await read(plan)
      const fresh=planChange(rows,plan.id,plan.action)
      if(JSON.stringify(fresh)!==JSON.stringify(plan))throw Error('目录或顺序已变化，请刷新后重选')
      const [url,body]=sortRequest(fresh)
      await checkTargets(fresh,guard,rows)
      guard()
      // Never repeat a possibly committed request. The observed tree is authoritative.
      try{await request(url,body)}catch{/* confirm by ID below */}
      for(let attempt=0;attempt<2;attempt++){
        if(attempt)await new Promise(resolve=>setTimeout(resolve,350))
        if(!canWrite(origin))break
        try{if(!verifyChange(await read(fresh,true),fresh))continue}
        catch{continue}
        return
      }
      throw Error('未能确认操作结果，已停止写入。请先核对原生文档树，避免重复操作。')
    }finally{running=false}
  }
  return {commit}
}

// Project a validated same-parent permutation without mutating the last snapshot.
function applyPreviewChange(rows,plan,cached){
  const {byId,children}=cached?.rows===rows?cached:moveIndex(rows)
  const siblings=children(plan.group.id)
  if(siblings.length!==plan.group.items.length||siblings.some((r,i)=>r.id!==plan.group.items[i][0]))
    throw Error('排序位置已变化，请刷新目录')
  const next=[]
  function append(row){
    next.push(row.order===next.length?row:{...row,order:next.length})
    const list=row.id===plan.group.id?plan.order.map(id=>byId.get(id)):children(row.id)
    for(const child of list)append(child)
  }
  for(const book of rows.filter(r=>r.kind==='book'))append(book)
  return next
}
// Restore the dragged item next to an original peer, preserving the other kind's slots.
// The reverse plan captures the entire expected post-write group for a fresh preflight.
function reverseSort(rows,plan){
  const peers=plan.group.items.filter(item=>item[2]===plan.kind).map(item=>item[0])
  const rank=peers.indexOf(plan.id)
  const action={type:'sort',targetId:rank?peers[rank-1]:peers[1],position:rank?'after':'before'}
  const inverse=planChange(rows,plan.id,action)
  if(!inverse.allowed||!inverse.order.every((id,i)=>id===plan.group.items[i][0]))return null
  return inverse
}

// One writer for all docks. A visible permutation is provisional until read back.
// No queued plan is rebased on an external edit or replayed after failure.
function createSortQueue({commit,canWrite,token,paint,onError,onNotice=()=>{}}){
  let verified,shown,undoPlan,timer,running=false,disposed=false,blocked=false
  const jobs=[]
  let exclusive=false,ticket=null
  const status=()=>({pending:jobs.length+(exclusive?1:0),blocked,undo:!exclusive&&!jobs.length&&undoPlan?undoPlan.fromLabel:'',
    ...(exclusive||undoPlan?.record?{hierarchy:true}:{})})
  async function relocate(rows,plan,context){
    guard()
    if(jobs.length||running||exclusive)throw Error('请等待当前操作完成')
    if(!context?.current?.())throw Error('操作目标已变化')
    exclusive=true
    paint(null,status(),null,{phase:'start'})
    // A dialog is part of this move. After the last decision, later input
    // cancels automatic navigation only, never verification or undo.
    let outcome,revision=context.navigationRevision?.()
    const confirm=async prompt=>{
      const answer=await context.confirm(prompt)
      revision=context.navigationRevision?.()
      return answer
    }
    try{
      outcome=await commit(plan,true,{...context,rows,confirm})
    }catch(error){
      if(disposed)return
      exclusive=false
      if(error.results){
        blocked=true
        ticket={failure:Symbol(),kind:'hierarchy',plan}
        undoPlan=null
        onError(error,plan,0)
      }else onNotice(error.message)
      paint(null,status(),null,{phase:'stop',refresh:true})
      return
    }
    if(disposed)return
    exclusive=false
    if(outcome.cancelled){paint(null,status(),null,{phase:'stop'});return}
    undoPlan=outcome.record?{record:outcome.record,fromLabel:outcome.record.fromLabel}:null
    const follow=context.current()&&revision===context.navigationRevision?.()
    paint(outcome.rows,status(),rows,{phase:'done',root:follow?context.root:null,plan})
  }
  function guard(origin){
    if(disposed||!canWrite(origin))throw Error('当前只读或插件已停用')
    if(exclusive)throw Error('正在移动文档，请稍候')
    if(blocked)throw Error('请先刷新文档树，核对上一次排序')
  }
  function reject(error){
    const failed=jobs[0],skipped=jobs.length-1
    const last=verified,previous=shown
    jobs.length=0
    blocked=true
    ticket={failure:Symbol(),kind:'sort',plan:failed.plan}
    shown=verified=undoPlan=null
    paint(last,status(),previous)
    onError(error,failed.plan,skipped)
  }
  function append(rows,plan,undo,cached){
    guard()
    if(!plan?.allowed||plan.action?.type!=='sort')throw Error('仅支持同级排序')
    if(jobs.length&&rows!==shown)throw Error('目录已更新，请重新拖动')
    const next=applyPreviewChange(rows,plan,cached)
    if(!jobs.length)verified=rows
    jobs.push({plan,next,undo,origin:token?.()})
    shown=next
    undoPlan=null
    paint(next,status(),rows)
    if(!running&&timer==null)timer=setTimeout(drain,0)
  }
  async function drain(){
    timer=null
    running=true
    try{
      while(!disposed&&jobs.length){
        const job=jobs[0]
        try{
          guard(job.origin)
          await commit(job.plan,true)
        }catch(error){
          if(!disposed)reject(error)
          return
        }
        if(disposed)return
        verified=job.next
        jobs.shift()
        if(!jobs.length){
          if(!job.undo)undoPlan=reverseSort(verified,job.plan)
          shown=verified=null
        }
        // The DOM already shows this order or a later drop. Only update the footer.
        paint(null,status())
      }
    }finally{running=false}
  }
  function undo(rows,context){
    guard()
    if(jobs.length||!undoPlan)return
    if(undoPlan.record){
      const inverse=planRestore(undoPlan.record,moveIndex(rows))
      if(!inverse.allowed){invalidate();throw Error(inverse.reason)}
      return relocate(rows,inverse,context)
    }
    const fresh=planChange(rows,undoPlan.id,undoPlan.action)
    if(JSON.stringify(fresh)!==JSON.stringify(undoPlan)){
      invalidate()
      throw Error('文档顺序已变化，无法撤销')
    }
    append(rows,undoPlan,true)
  }
  function invalidate(rows){
    if(!undoPlan||exclusive)return
    if(rows&&undoPlan.record){
      try{if(moveSnapshot(moveIndex(rows),undoPlan.record)===undoPlan.record.after)return}catch{}
    }
    undoPlan=null
    paint(null,status())
  }
  return {
    submit:(rows,plan,cached,context)=>plan.action?.type==='hierarchy'?
      relocate(rows,plan,context):append(rows,plan,false,cached),undo,status,invalidate,
    recoveryTicket:()=>ticket,
    sameFailure:proof=>!!ticket&&ticket.failure===proof?.failure,
    // A second dock may start a newer check of the same failed operation.
    beginRecovery(){
      if(!ticket||disposed)return null
      ticket={...ticket}
      return ticket
    },
    // Only suppress a complete, exact sibling notification being independently
    // read back by the worker. Unknown or external changes still trigger refresh.
    covers(event){
      const plan=jobs[0]?.plan
      if(!running||!plan||!event||event.notebook!==plan.book)return false
      const path=plan.targets[0].path
      return event.parentPath===(path.slice(0,path.lastIndexOf('/'))||'/')&&
        Array.isArray(event.childIDs)&&event.childIDs.length===plan.order.length&&
        event.childIDs.every((id,i)=>id===plan.order[i])
    },
    recover(proof,root){
      if(!blocked||disposed||!proof||proof!==ticket)return false
      ticket=null
      blocked=false
      paint(null,status(),null,{phase:'recovered',root})
      return true
    },
    dispose(){
      disposed=true
      ticket=null
      clearTimeout(timer)
      jobs.length=0
      shown=verified=undoPlan=null
    }
  }
}
module.exports={manualSort,moveIndex,createSortHint,planChange,createMoveService,applyPreviewChange,verifyChange,createSortQueue,reverseSort}
