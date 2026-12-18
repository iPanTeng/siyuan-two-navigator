// One local CommonJS graph for the SiYuan entry and the network-free demo.
// Runtime sources use literal, extensionless imports. Only SiYuan is external.
const fs=require('node:fs')
const path=require('node:path')
const entries={plugin:['dock.js'],preview:['preview/sample.js','preview/manage.js']}
function source(file){
  if(!/^(preview\/)?[a-z-]+\.js$/.test(file))throw Error('非法模块路径 '+file)
  return fs.readFileSync(path.join(__dirname,file),'utf8')
}
function compile(file){
  const dependencies=new Set()
  const body=source(file).replace(/\brequire\((['"])([^'"]+)\1\)/g,(call,quote,id)=>{
    if(id==='siyuan'&&['dock.js','appearance.js'].includes(file))return call
    if(!id.startsWith('.'))throw Error(file+' 未支持的依赖 '+id)
    const key=path.posix.join(path.posix.dirname(file),id+'.js')
    dependencies.add(key)
    return 'modules['+JSON.stringify(key)+']'
  })
  if(/\brequire\s*\(/.test(body.replace("require('siyuan')",'')))
    throw Error(file+' 只支持静态依赖')
  return {body,dependencies}
}
function validateInputs(inputs){
  const seen=new Set()
  for(const file of inputs){
    if(seen.has(file))throw Error('重复模块 '+file)
    for(const dep of compile(file).dependencies)
      if(!seen.has(dep))throw Error(file+' 缺少前置模块 '+dep)
    seen.add(file)
  }
}
function bundleInputs(target){
  if(!Object.hasOwn(entries,target))throw Error('未知构建目标 '+target)
  const seen=new Set(),stack=new Set()
  function add(file){
    if(stack.has(file))throw Error('循环依赖 '+file)
    if(seen.has(file))return
    stack.add(file)
    for(const dep of compile(file).dependencies)add(dep)
    stack.delete(file)
    seen.add(file)
  }
  entries[target].forEach(add)
  const inputs=[...seen]
  validateInputs(inputs)
  return inputs
}
function bundle(target){
  const units=bundleInputs(target).map(file=>{
    const {body}=compile(file)
    return '// '+file+'\nmodules['+JSON.stringify(file)+']=(()=>{\nconst module={exports:{}}\n'+body+'\nreturn module.exports\n})()'
  })
  const start=target==='plugin'?"module.exports=modules['dock.js']":
    "modules['preview/manage.js'].startPreview(document.getElementById('navigator'),modules['preview/sample.js'])"
  return ["'use strict'","const modules=Object.create(null)",...units,start,''].join('\n')
}
module.exports={bundleInputs,validateInputs,bundle}
