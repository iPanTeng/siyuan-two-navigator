const folderKey='custom-two-navigator-folder'

function verifyFolderAttrs(attrs,id){
  if(!attrs||typeof attrs!=='object'||Array.isArray(attrs))throw Error('未能读取属性')
  if(attrs.id!==undefined&&attrs.id!==id)throw Error('文档 ID 不符')
  return attrs
}
// placement is persisted intent. kind is its current projection, never a storage value.
function readPlacement(attrs){
  const raw=attrs[folderKey]
  if(raw===undefined||raw==='')return 'auto'
  if(raw==='true')return 'folder'
  if(raw==='false')return 'note'
  throw Error('原标记无法识别')
}
// Never use this tolerant decoder for a mutation. A corrupt value has
// its own visible warning and cannot become an automatic folder.
function displayPlacement(attrs){
  try{return readPlacement(attrs)}catch{return 'invalid'}
}
function resolveKind(placement,depth,limit){
  if(!['folder','note','auto'].includes(placement)||!Number.isSafeInteger(depth)||depth<1||
     !Number.isSafeInteger(limit)||limit<0)throw Error('文档层级或标记异常')
  return placement==='auto'?(depth<=limit?'folder':'note'):placement
}
function markerKind(attrs){return resolveKind(readPlacement(attrs),1,0)}
function placementOf(row){
  return row.kind==='book'?'book':row.placement??(row.kind==='folder'?'folder':'auto')
}
function matchesPlacement(row,attrs){
  verifyFolderAttrs(attrs,row.id)
  return row.placement===undefined?markerKind(attrs)===row.kind:readPlacement(attrs)===row.placement
}
function applyPlacement(row,placement){
  row.placement=placement
  row.kind=placement==='invalid'?'note':resolveKind(placement,row.sourceDepth,row.depthLimit)
}
// Mutate only newly built snapshots. A hidden/collapsed ancestor still counts.
function projectPlacement(rows,limit,requireFolderChain=false){
  const byId=new Map(rows.map(row=>[row.id,row])),depths=new Map()
  if(byId.size!==rows.length)throw Error('文档 ID 重复')
  for(const row of rows){
    if(row.kind==='book')continue
    const path=[]
    let item=row
    while(item&&item.kind!=='book'&&!depths.has(item.id)){
      if(path.length>=rows.length)throw Error('父链异常')
      path.push(item)
      item=byId.get(item.parentId)
    }
    if(!item)throw Error('缺少上级目录')
    let depth=depths.get(item.id)??0
    while(path.length){
      const doc=path.pop()
      doc.sourceDepth=++depth
      doc.depthLimit=limit
      depths.set(doc.id,depth)
      applyPlacement(doc,placementOf(doc))
      // Keep the saved ID membership even when a note ancestor hides it.
      if(requireFolderChain&&doc.kind==='folder'&&byId.get(doc.parentId).kind==='note')doc.kind='note'
    }
  }
  return rows
}

// Always walk the real parents. Display indentation may omit ordinary notes.
function documentLocation(row,find,separator=' / '){
  const chain=[],seen=new Set()
  while(row){
    if(seen.has(row.id))throw Error('文档层级异常，目录父链重复')
    seen.add(row.id)
    chain.push(row)
    if(row.kind==='book')break
    row=find(row.parentId)
  }
  if(!row)throw Error('文档层级已变化，找不到上级目录，请刷新')
  chain.reverse()
  const ids=chain.slice(1).map(r=>r.id)
  return {book:row.id,path:ids.length?'/'+ids.join('/')+'.sy':'/',label:chain.map(r=>r.title).join(separator)}
}
module.exports={readPlacement,displayPlacement,resolveKind,placementOf,applyPlacement,projectPlacement,matchesPlacement,documentLocation,verifyFolderAttrs,markerKind,folderKey}
