const folderKey='custom-two-navigator-folder'

function verifyFolderAttrs(attrs,id){
  if(!attrs||typeof attrs!=='object'||Array.isArray(attrs))throw Error('未能读取属性')
  if(attrs.id!==undefined&&attrs.id!==id)throw Error('文档 ID 不符')
  return attrs
}
function markerKind(attrs){
  if(![undefined,'','true','false'].includes(attrs[folderKey]))throw Error('原标记无法识别')
  return attrs[folderKey]==='true'?'folder':'note'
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
module.exports={documentLocation,verifyFolderAttrs,markerKind,folderKey}
