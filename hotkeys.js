// Native command dispatch owns key matching and custom key bindings. We only
// remember the current keyboard target, never the last opened document.
function keySelection(id,selected,available){
  if(!id||selected.size&&!selected.has(id))return null
  const ids=selected.size?[...selected]:[id]
  return ids.every(available)?ids:null
}
// SiYuan 3.9 uses bindings.keys when present, even if custom still has a value.
function moveBindings(entry){
  if(entry?.bindings){
    const {version,keys}=entry.bindings
    return version===1&&Array.isArray(keys)?keys.filter(key=>typeof key==='string'&&key):[]
  }
  return Array.isArray(entry?.custom)?entry.custom:entry?.custom?[entry.custom]:[]
}
// The host already matched the command. Disambiguate its alternate bindings
// only to decide whether this particular shortcut conflicts with another one.
function canonicalMoveKey(key,mac){
  if(typeof key!=='string')return ''
  if(mac||!key.startsWith('⌃'))return key
  if(key==='⌃D')return ''
  return key.replace('⌘','').replace('⌃','').replace(/^([⌥⇧]*)/,'$1⌘')
}
function moveChords(keys,e,mac){
  keys=keys.map(k=>canonicalMoveKey(k,mac)).filter(Boolean)
  if(keys.length<=1)return keys
  const symbol={BracketLeft:'[',BracketRight:']',Comma:',',Period:'.',Slash:'/',Minus:'-',Equal:'='}
  const key=symbol[e.code]||e.code?.match(/^(?:Key|Digit)([A-Z0-9])$/)?.[1]||e.key?.toUpperCase()
  const matches=keys.filter(k=>k.replace(/^[⌃⌥⇧⌘]+/,'').toUpperCase()===key&&
    k.includes('⌥')===!!e.altKey&&k.includes('⇧')===!!e.shiftKey&&
    k.includes('⌘')===!!(mac?e.metaKey:e.ctrlKey)&&k.includes('⌃')===!!(mac&&e.ctrlKey))
  return matches.length?matches:keys
}
function hasMoveConflict(keymap,plugin,command,chord,mac=true){
  chord=canonicalMoveKey(chord,mac)
  if(!chord)return false
  const own=keymap?.plugin?.[plugin]?.[command]
  const seen=new Set()
  function used(entry){
    if(!entry||entry===own||typeof entry!=='object'||seen.has(entry))return false
    seen.add(entry)
    if(moveBindings(entry).some(k=>canonicalMoveKey(k,mac)===chord))return true
    return Object.values(entry).some(used)
  }
  return used(keymap)
}
// SiYuan keeps bindings after a plugin is disabled. Ignore only the two
// matching commands of an unloaded edition. Never edit the host keymap.
function activeMoveMap(map,plugin,win){
  const loaded=win.siyuan?.ws?.app?.plugins
  if(!map?.plugin||!Array.isArray(loaded)||!loaded.includes(plugin)||
     !loaded.every(p=>typeof p?.name==='string'&&p.name))return map
  let filtered
  for(const [name,group] of Object.entries(map.plugin)){
    if(!group?.navIndent||!group.navOutdent||loaded.some(p=>p.name===name))continue
    filtered??={...map.plugin}
    const {navIndent,navOutdent,...rest}=group
    filtered[name]=rest
  }
  return filtered?{...map,plugin:filtered}:map
}
function bindMoveCommands(plugin,win,keymap,notice=()=>{}){
  let key=null,active=true,lastWarning=''
  const mac=!win.navigator||/Mac/i.test(win.navigator.userAgentData?.platform||win.navigator.platform)
  const handled=new WeakSet()
  function capture(e){
    key=e
    queueMicrotask(()=>{if(key===e)key=null})
  }
  win.addEventListener('keydown',capture,true)
  function route(context,command){
    if(!active||plugin.stopped||context?.source!=='shortcut')return null
    const e=win.event?.type==='keydown'?win.event:key
    if(!e||e.repeat||e.isComposing||e.keyCode===229||handled.has(e))return null
    for(const panel of plugin.panels?.values()||[]){
      const run=panel.keyTarget?.(e)
      if(!run)continue
      const map=activeMoveMap(keymap(),plugin,win),binding=map?.plugin?.[plugin.name]?.[command.langKey]
      const keys=moveBindings(binding??{custom:command.customHotkey??command.hotkey})
      if(!keys.length)return null
      const chord=moveChords(keys,e,mac).find(k=>hasMoveConflict(map,plugin.name,command.langKey,k,mac))
      if(chord){
        if(lastWarning!==chord)notice('快捷键 '+chord+' 已被占用，请在思源快捷键设置中改键。')
        lastWarning=chord
        return null
      }
      lastWarning=''
      return {e,run}
    }
    return null
  }
  for(const [type,langKey,langText,hotkey] of [
    ['indent','navIndent','笔记降一级','⌥⌘]'],['outdent','navOutdent','笔记升一级','⌥⌘[']
  ]){
    const command={langKey,langText,hotkey,
      when:context=>!!route(context,command),
      callback:context=>{
        const match=route(context,command)
        if(!match)return
        handled.add(match.e)
        match.run(type)
      }}
    plugin.addCommand(command)
  }
  return ()=>{active=false;key=null;win.removeEventListener('keydown',capture,true)}
}
module.exports={keySelection,hasMoveConflict,bindMoveCommands}
