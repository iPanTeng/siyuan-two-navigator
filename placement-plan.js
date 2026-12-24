const {moveIndex}=require('./moves')

// Validate a whole notebook or a complete selected branch with its ancestors.
// Filtered, flattened or expanded UI rows are never valid input.
function treeDepths(rows,index){
  const depths=new Map()
  for(const row of rows){
    if(row.kind==='book'){
      if(row.parentId!=null)throw Error('笔记本层级异常')
      depths.set(row.id,0)
    }
    if(row.hasSubDocs===true&&!index.children(row.id).length)throw Error('子项不完整，请刷新后重选')
  }
  for(let row of rows){
    const path=[]
    while(!depths.has(row.id)){
      if(path.length>=rows.length)throw Error('父子关系异常')
      path.push(row)
      row=index.byId.get(row.parentId)
      if(!row)throw Error('缺少父文档，请刷新后重选')
    }
    let depth=depths.get(row.id)
    while(path.length)depths.set(path.pop().id,++depth)
  }
  return depths
}
// Map iteration visits appended children once, including overlapping selections.
function includeDescendants(index,plan,target){
  for(const id of plan.keys()){
    for(const child of index.children(id)){
      if(!plan.has(child.id))plan.set(child.id,target??child.kind)
    }
  }
  return plan
}
function planBranch(rows,rootIds,target,index=moveIndex(rows)){
  if(!['note','folder'].includes(target)||!rootIds.length)throw Error('请选择换栏目标')
  treeDepths(rows,index)
  const result=new Map(),selected=new Set(rootIds)
  for(const id of selected){
    const row=index.byId.get(id)
    if(!row||row.kind==='book')throw Error('目标已变化，请刷新后重选')
    result.set(id,target)
    if(target==='folder'){
      // A batch may explicitly select both parent and child. Never add ancestors.
      const parent=index.byId.get(row.parentId)
      if(parent.kind==='note'&&!selected.has(parent.id)){
        const error=Error('换栏失败，请先把上级文档「'+parent.title+'」显示在目录栏')
        error.code='PARENT_IN_NOTES'
        throw error
      }
    }
  }
  return target==='note'?includeDescendants(index,result,'note'):result
}
function planDepth(rows,limit,index=moveIndex(rows)){
  if(!Number.isSafeInteger(limit)||limit<0)throw Error('请输入非负整数层级')
  const depths=treeDepths(rows,index),result=new Map()
  if(!rows.length)throw Error('当前没有笔记本')
  for(const row of rows){
    if(row.kind!=='book')result.set(row.id,depths.get(row.id)<=limit?'folder':'note')
  }
  return result
}
module.exports={planBranch,planDepth,includeDescendants}
