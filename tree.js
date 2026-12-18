// Keep the source parent untouched even if the two views skip different ancestors.
function project(rows,selectedId,expandedIds,{sort,query,nested=true,pinned}={}){
  const byId=new Map(rows.map(row=>[row.id,row])), dirs=new Map(), notes=new Map()
  const root=Symbol('root')
  function append(index,parent,row){
    if(!index.has(parent)) index.set(parent,[])
    index.get(parent).push(row)
  }
  for(const row of [...rows].sort((a,b)=>a.order-b.order)){
    if(row.kind==='note') append(notes,row.parentId,row)
    else {
      let parent=byId.get(row.parentId)
      while(parent?.kind==='note') parent=byId.get(parent.parentId)
      append(dirs,parent?.id??root,row)
    }
  }
  if(sort==='asc'||sort==='desc'){
    const compare=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'}).compare
    for(const siblings of notes.values())siblings.sort((a,b)=>(sort==='asc'?1:-1)*compare(a.title,b.title))
  }
  function flatten(index,start){
    const result=[]
    // Follow only the extra ancestors needed to expose pins under folded notes.
    // A real folder ends the note scope even when it is itself pinned in SiYuan.
    const ancestors=new Set()
    if(index===notes&&pinned)for(const id of pinned){
      let parent=byId.get(byId.get(id)?.parentId)
      while(parent?.kind==='note'&&!ancestors.has(parent.id)){
        ancestors.add(parent.id)
        parent=byId.get(parent.parentId)
      }
    }
    function visit(id,depth,branch,hidden=false){
      for(const item of index.get(id)||[]){
        const show=!hidden||pinned.has(item.id)
        const expanded=expandedIds.has(item.id)
        if(show)result.push({...item,branch:branch??item.id,depth,hasChildren:!!index.get(item.id)?.length,
          expanded,count:notes.get(item.id)?.length||0})
        if(show&&expanded||ancestors.has(item.id))visit(item.id,depth+1,branch??item.id,!show||!expanded)
      }
    }
    visit(start,0)
    return result
  }
  const directories=flatten(dirs,root)
  const normalize=text=>text.normalize('NFKC').toLowerCase()
  const keyword=normalize(query||'').trim()
  if(!keyword)return {directories,notes:flatten(notes,selectedId)}
  const results=[],visited=new Set()
  function search(id){
    for(const item of notes.get(id)||[]){
      if(visited.has(item.id))continue
      visited.add(item.id)
      if(normalize(item.title).includes(keyword))results.push({...item,depth:0,hasChildren:false,expanded:false})
      if(nested)search(item.id)
    }
  }
  search(selectedId)
  return {directories,notes:results}
}
// Work on the projected tree so an intervening note never leaks into the directory pane.
function expandBranch(items,id,expanded){
  const i=items.findIndex(row=>row.id===id)
  if(i<0)return
  let depth=items[i].depth
  for(let j=i-1;j>=0&&depth;j--)if(items[j].depth<depth){
    expanded.add(items[j].id)
    depth=items[j].depth
  }
  for(let j=i;j<items.length&&(j===i||items[j].depth>items[i].depth);j++){
    if(items[j].hasChildren)expanded.add(items[j].id)
  }
}
// Trace the two projections without expanding notes skipped by the left tree.
function locationFor(find,id){
  let item=find(id)
  if(!item)return null
  let dir=item.kind==='note'?undefined:item.id
  const expand=[],seen=new Set([id])
  while(item.kind!=='book'){
    item=find(item.parentId)
    if(!item||seen.has(item.id))return null
    seen.add(item.id)
    if(item.kind==='note'){
      if(dir===undefined)expand.push(item.id)
    }else if(dir===undefined)dir=item.id
    else expand.push(item.id)
  }
  return {dir,expand}
}

// Move expanded descendants with the pinned row, without changing source order.
// Nested pins take precedence over the inherited group.
function partitionNotes(rows,links){
  const buckets=new Map(links.filter(r=>!r.kind||r.kind==='note').map(r=>[r.id,[]]))
  const rest=[],stack=[],seen=new Set()
  for(const row of rows){
    if(row.kind!=='note'||seen.has(row.id))continue
    seen.add(row.id)
    stack.length=row.depth
    const own=buckets.get(row.id)
    const group=own||stack.at(-1)||rest
    group.push(own?{...row,depth:0}:{...row,depth:group===rest?row.depth:stack.filter(b=>b===group).length})
    stack.push(group)
  }
  return {fixed:[...buckets.values()].flat(),rest}
}
const titleSegments=new Intl.Segmenter('zh',{granularity:'grapheme'})
function markedTitle(title,query,escape){
  const key=query.normalize('NFKC').trim().toLowerCase()
  if(!key)return escape(title)
  let text='',offset=0,out='',from=0
  const starts=[],ends=[]
  for(const {segment:c} of titleSegments.segment(title)){
    const part=c.normalize('NFKC').toLowerCase()
    for(let i=0;i<part.length;i++){starts.push(offset);ends.push(offset+c.length)}
    text+=part
    offset+=c.length
  }
  for(let i=text.indexOf(key);i>=0;i=text.indexOf(key,i+key.length)){
    if(starts[i]<from)continue
    out+=escape(title.slice(from,starts[i]))+'<mark>'+escape(title.slice(starts[i],ends[i+key.length-1]))+'</mark>'
    from=ends[i+key.length-1]
  }
  return out+escape(title.slice(from))
}
module.exports={project,locationFor,expandBranch,partitionNotes,markedTitle}
