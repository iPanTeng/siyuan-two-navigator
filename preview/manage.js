const {moveSnapshot,simulateMove}=require('../hierarchy')
const {folderUI}=require('../folder-ui')
const {manualSort,moveIndex,createSortQueue}=require('../moves')
const {mount}=require('../view')
// Local demonstration only. There is no network adapter in this page.
const {planBranch}=require('../placement-plan')
const {collectCandidates}=require('../folders')
function createPreviewService(getRows){
  let sequence=0
  function create(parent,title,folder=false){
    const rows=getRows()
    const row={id:'example-'+(++sequence),title:title.trim(),kind:folder?'folder':'note',
      parentId:parent.id,order:rows.length,sortMode:6,body:'本页示例内容，刷新后恢复。'}
    rows.push(row)
    return row
  }
  async function currentKind(snapshot){
    const row=getRows().find(r=>r.id===snapshot.id)
    if(!row)throw Error('示例数据已变化')
    return row.kind
  }
  return {
    currentKind,
    conversionCandidates:(info,targets,action,signal)=>
      collectCandidates(info,targets,action,signal,currentKind),
    async createUntitled(parent){return create(parent,'未命名文档')},
    async createDocument(parent,title){return create(parent,title)},
    async createFolder(parent,title){
      const row=create(parent,title,true)
      return {result:{done:[row],failed:[],skipped:[]}}
    },
    async setFolders(selected,enabled){
      const ids=planBranch(getRows(),selected.map(r=>r.id),enabled?'folder':'note')
      const done=getRows().filter(r=>ids.has(r.id))
      for(const r of done)r.kind=enabled?'folder':'note'
      return {done,failed:[],skipped:[],focus:selected[0]?.id}
    }
  }
}

// The standalone sample has no kernel to supply the real child count.
function updateParentIcons(rows){
  const parents=new Set(rows.map(row=>row.parentId))
  for(const row of rows)row.hasSubDocs=parents.has(row.id)
}

function startPreview(root,rows){
  updateParentIcons(rows)
  for(const row of rows)row.sortMode=manualSort
  const original=rows.map(row=>({...row}))
  const service=createPreviewService(()=>rows)
  let timer
  function notify(message){
    clearTimeout(timer)
    let output=document.querySelector('.demo-message')
    if(!output){
      output=document.createElement('output')
      output.className='demo-message'
      document.body.append(output)
    }
    output.textContent=message+' · 仅本页示例'
    timer=setTimeout(()=>output.remove(),2600)
  }
  const moves=createSortQueue({
    canWrite:()=>true,onNotice:notify,async commit(plan,confirmed,context){
      if(plan.action.type!=='hierarchy')return
      if(plan.cross&&await context.confirm({type:'cross',count:plan.roots.length,text:'仅在本页示例中移动'})!=='ok')return {cancelled:true}
      if(!context.current())return {cancelled:true}
      const start=moveIndex(rows)
      let next=rows
      for(const step of plan.steps)next=simulateMove(moveIndex(next),step)
      return {rows:next,record:plan.restore?null:{id:plan.id,ids:plan.ids,roots:plan.roots,parents:plan.parents,
        fromLabel:plan.fromLabel,orders:plan.parents.map(k=>start.children(k).map(r=>r.id)),
        after:moveSnapshot(moveIndex(next),plan),modes:plan.parents.map(()=>6)}}
    },
    paint(next,status,previous,change){
      if(next){
        rows=next
        updateParentIcons(rows)
        if(change){view.update(rows);view.followMove(change.plan)}
        else view.reorder(rows)
      }
      view.sortStatus(status)
    },
    onError:(...args)=>ui.moveError(...args)
  })
  const ui=folderUI({service,moves,canWrite:()=>true,load:async()=>rows,notify,
    refresh(id){updateParentIcons(rows);view.update(rows);if(id)view.reveal(id)}})
  function menu(items,x,y){
    const pop=document.createElement('dialog')
    pop.className='two-nav-dialog demo-menu'
    for(const item of items){
      const button=document.createElement('button')
      button.textContent=(item.checked?'✓ ':'')+item.label
      button.onclick=()=>{pop.close();item.click()}
      pop.append(button)
    }
    pop.onclose=()=>pop.remove()
    pop.onclick=e=>{if(e.target===pop)pop.close()}
    document.body.append(pop)
    pop.showModal()
    pop.style.left=Math.max(6,Math.min(x,innerWidth-pop.offsetWidth-6))+'px'
    pop.style.top=Math.max(6,Math.min(y,innerHeight-pop.offsetHeight-6))+'px'
  }
  const view=mount(root,rows,{commands:ui.commands,move:ui.move,undo:ui.undo,menu,reset(){
    moves.invalidate()
    rows.splice(0,rows.length,...original.map(r=>({...r})))
    view.update(rows)
  }})
}
module.exports={createPreviewService,startPreview}
