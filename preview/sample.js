// Fictional data for the network-free demo only.
const rows=[]
function add(id,parentId,title,kind='note',body=''){
  rows.push({id,parentId,title,kind,body,order:rows.length})
}
add('life',null,'生活','book')
add('travel','life','旅行计划','folder')
add('packing','travel','行李清单','note','充电器、雨伞、保温杯。出发前再检查一次证件。')
add('stay','travel','住宿备选')
add('food','travel','想去的餐厅')
add('reading','life','读书记录','folder')
add('booklist','reading','今年想读的书')
add('work',null,'工作','book')
add('weekly','work','每周计划')
add('library',null,'资料库','book')
add('ideas','library','灵感收藏')
add('account','library','账户','folder')
add('jp','account','JP')
add('apple','jp','APPLE')
add('mail','account','GMAIL')
module.exports=rows
