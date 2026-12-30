const defaults=require('./hotkey-defaults.json'),NAME=require('./brand.json').name;
const APP_STORE=process.mas===true;
const WINDOWS=process.platform==='win32';
const DEFAULT_SHORTCUT=APP_STORE?defaults.appStoreHold:WINDOWS?defaults.windowsHold:defaults.hold, DEFAULT_LOCK_KEY=defaults.lock;
const BACKUP_SHORTCUT=defaults.windowsBackup;
const SHIFT=1<<17, CONTROL=1<<18, ALT=1<<19, COMMAND=1<<20, FN=1<<23;
const modifiers=[['Control','⌃',CONTROL],['Alt','⌥',ALT],['Shift','⇧',SHIFT],['Command','⌘',COMMAND],['Fn','Fn',FN]];
const windowsNames={Control:'Ctrl',Alt:'Alt',Shift:'Shift',Command:'Win',Fn:'Fn'};
const table=[];
const add=(kind,rows)=>{for(const [name,code,label=name,windows=label] of rows)table.push({name,code,kind,label,windows});};
add('letter',Object.entries({A:0,S:1,D:2,F:3,H:4,G:5,Z:6,X:7,C:8,V:9,B:11,Q:12,W:13,E:14,R:15,Y:16,T:17,'1':18,'2':19,'3':20,'4':21,'6':22,'5':23,'9':25,'7':26,'8':28,'0':29,O:31,U:32,I:34,P:35,L:37,J:38,K:40,N:45,M:46}));
add('sign',[['IntlBackslash',10,'§','\\'],['Equal',24,'='],['Minus',27,'-'],['BracketRight',30,']'],['BracketLeft',33,'['],['Quote',39,"'"],['Semicolon',41,';'],['Backslash',42,'\\'],['Comma',43,','],['Slash',44,'/'],['Period',47,'.'],['Backquote',50,'`'],['IntlYen',93,'¥','`'],['IntlRo',94,'_','/']]);
add('pad',[['KeypadDecimal',65,'Keypad .','Num .'],['KeypadMultiply',67,'Keypad *','Num *'],['KeypadAdd',69,'Keypad +','Num +'],['KeypadDivide',75,'Keypad /','Num /'],['KeypadEnter',76,'Keypad Enter','Num Enter'],['KeypadSubtract',78,'Keypad -','Num -'],['KeypadEqual',81,'Keypad =','Num ='],['Keypad0',82,'Keypad 0','Num 0'],['Keypad1',83,'Keypad 1','Num 1'],['Keypad2',84,'Keypad 2','Num 2'],['Keypad3',85,'Keypad 3','Num 3'],['Keypad4',86,'Keypad 4','Num 4'],['Keypad5',87,'Keypad 5','Num 5'],['Keypad6',88,'Keypad 6','Num 6'],['Keypad7',89,'Keypad 7','Num 7'],['Keypad8',91,'Keypad 8','Num 8'],['Keypad9',92,'Keypad 9','Num 9'],['KeypadComma',95,'Keypad ,','Num ,']]);
add('edit',[['Return',36,'Return','Enter'],['Tab',48],['Space',49],['Delete',51,'Delete','Backspace'],['ForwardDelete',117,'Forward Delete','Delete'],['Left',123,'←'],['Right',124,'→'],['Down',125,'↓'],['Up',126,'↑']]);
add('free',[['F1',122],['F2',120],['F3',99],['F4',118],['F5',96],['F6',97],['F7',98],['F8',100],['F9',101],['F10',109],['F11',103],['F12',111],['F13',105],['F14',107],['F15',113],['F16',106],['F17',64],['F18',79],['F19',80],['F20',90],['F21',210],['F22',211],['F23',212],['F24',213],
  ['Home',115],['End',119],['PageUp',116,'Page Up'],['PageDown',121,'Page Down'],['Help',114,'Help','Insert'],['KeypadClear',71,'Keypad Clear','Num Lock'],['ContextMenu',110,'Menu'],['Eisu',102,'英数'],['Kana',104,'かな'],['PrintScreen',200,'Print Screen'],['ScrollLock',201,'Scroll Lock'],['Pause',202]]);
const byName=new Map(table.map(key=>[key.name,key])),byCode=new Map(table.map(key=>[key.code,key]));
const FN_BY_ITSELF=new Set([...Array(24)].map((_,i)=>byName.get('F'+(i+1)).code).concat(['Home','End','PageUp','PageDown','Help','ForwardDelete','Left','Right','Up','Down'].map(name=>byName.get(name).code)));
const FN_TWINS={Home:'Left',End:'Right',PageUp:'Up',PageDown:'Down',ForwardDelete:'Delete',KeypadEnter:'Return'};
const PICTURE_KEYS=new Set([129,130,131,144,145,160,176,177,178]);
const ESCAPE=53,CAPS_LOCK=57;
const allMask=modifiers.reduce((v,m)=>v|m[2],0);
const CORNER=new Set([50,10]);
let layoutLabels={},isoKeyboard=false;
function setLayout(value){
  const labels={};
  for(const [code,label] of Object.entries(value?.labels??{}))if(typeof label==='string'&&label.trim()&&label.length<=3)labels[code]=label.toLocaleUpperCase().length===label.length?label.toLocaleUpperCase():label;
  layoutLabels=labels;isoKeyboard=value?.iso===true;
}
const writes=key=>!!key&&['letter','sign','pad'].includes(key.kind);
const strong=flags=>(flags&~SHIFT)!==0;
const typedKey=(key,leader,flags)=>!strong(flags)&&(!!leader||(!!key&&['sign','pad'].includes(key.kind)));
function parseShortcut(value){
  if(typeof value!=='string')return null;
  const found=[];let flags=0;
  for(const part of value.split('+')){
    const mod=modifiers.find(m=>m[0]===part);
    if(mod){if(flags&mod[2]||found.length)return null;flags|=mod[2];}
    else if(byName.has(part)&&found.length<2&&!found.includes(byName.get(part)))found.push(byName.get(part));
    else return null;
  }
  if(!flags&&!found.length)return null;
  const key=found.at(-1)??null,leader=found.length===2?found[0]:null;
  return {keyCode:key?.code??null,flags,...(leader?{leader:leader.code}:{}),...(typedKey(key,leader,flags)?{typed:true}:{})};
}
const domNames={Enter:'Return',Backspace:'Delete',Delete:'ForwardDelete',Insert:'Help',ArrowLeft:'Left',ArrowRight:'Right',ArrowUp:'Up',ArrowDown:'Down',NumLock:'KeypadClear',NumpadClear:'KeypadClear',Lang1:'Kana',Lang2:'Eisu',KanaMode:'Kana'};
function fromDomKey(code){
  if(/^(Shift|Control|Alt|Meta|Fn)/.test(code))return [];
  if(code==='CapsLock')return [CAPS_LOCK];
  if(isoKeyboard&&(code==='Backquote'||code==='IntlBackslash'))return [code==='Backquote'?10:50];
  const key=byName.get(domNames[code]??code.replace(/^(Key|Digit)(?=.$)/,'').replace(/^Numpad/,'Keypad'));
  return [key?key.code:-1];
}
function validShortcut(value){
  const p=parseShortcut(value);if(!p)return false;
  if(APP_STORE)return p.keyCode!==null&&p.leader===undefined&&!(p.flags&FN)&&(p.flags!==0||byCode.get(p.keyCode).kind==='free');
  if(WINDOWS&&p.flags&FN)return false;
  return p.flags!==0||p.leader!==undefined||['free','sign'].includes(byCode.get(p.keyCode).kind);
}
function validLockKey(value){const p=parseShortcut(value);return !!p&&p.keyCode!==null&&p.leader===undefined&&(!WINDOWS||!(p.flags&FN));}
function fromNative(event){
  if(!event||!Number.isInteger(event.flags))return null;
  const parts=modifiers.filter(m=>(event.flags&m[2])!==0).map(m=>m[0]);
  for(const code of [event.leader,event.keyCode]){
    if(code===null||code===undefined)continue;
    const key=byCode.get(code);if(!key)return null;parts.push(key.name);
  }
  return parts.join('+')||null;
}
const written=key=>layoutLabels[key.code]&&['letter','sign'].includes(key.kind)?layoutLabels[key.code]:WINDOWS?key.windows:key.label;
const spoken={Left:'left arrow',Right:'right arrow',Up:'up arrow',Down:'down arrow'};
function describeShortcut(value){
  let parts=String(value).split('+');
  if(parts.includes('Fn')&&!WINDOWS)parts=parts.map(part=>FN_TWINS[part]??part);
  const key=part=>byName.get(part);
  if(WINDOWS){const words=parts.map(p=>windowsNames[p]??(key(p)?written(key(p)):p));return{label:words.join(' + '),name:parts.map((p,i)=>spoken[p]??words[i]).join(' + '),keys:words};}
  const symbols=parts.map(p=>modifiers.find(m=>m[0]===p)?.[1]??(key(p)?written(key(p)):p));
  return{label:symbols.join(' '),name:parts.map((p,i)=>p==='Alt'?'Option':spoken[p]??(key(p)?symbols[i]:p)).join(' + '),keys:symbols};
}
function describePressed({flags=0,keys=[]}={}){
  const value=[...modifiers.filter(m=>(flags&m[2])!==0).map(m=>m[0]),...keys.map(code=>byCode.get(code)?.name).filter(Boolean)];
  const shown=value.length?describeShortcut(value.join('+')).keys:[];
  return [...shown,...keys.filter(code=>!byCode.has(code)).map(code=>code===CAPS_LOCK?'Caps Lock':code===ESCAPE?'Esc':'?')];
}
const BASIC={A:'selects everything',C:'copies',V:'pastes',X:'cuts',Z:'undoes',S:'saves',Q:WINDOWS?'quits apps':'quits the app you are in',W:'closes the window'};
function judgeCandidate({kind='hold',flags=0,keys=[],picture=false}={},other=null){
  const no=(reason,title,text)=>({ok:false,reason,title,text});
  const key=code=>byCode.get(code),label=code=>describeShortcut(key(code).name).keys[0];
  const add=WINDOWS?'Ctrl, Alt or the Windows key':'⌃, ⌥ or ⌘',main=WINDOWS?'Ctrl':'⌘';
  if(picture||keys.some(code=>PICTURE_KEYS.has(code)))return no('picture','That key works as its picture now',WINDOWS?'It changes the volume or the screen, and no app hears it as an F-key. Hold the Fn key of your keyboard and press it again.':'It changes the brightness, the sound or the like, and no app hears it as an F-key. Hold Fn and press it again.');
  if(keys.includes(CAPS_LOCK))return no('caps-lock','Caps Lock can’t be the key','It switches on and off instead of staying down, so '+NAME+' can’t tell when you let go. Press another key.');
  if(keys.some(code=>!key(code)))return no('unknown',NAME+' can’t use that key','Your keyboard gives it no name that apps can recognise. Press another key.');
  if(keys.length>2)return no('too-many','That is more than two keys at once','Use one key, or two at most, with any of '+(WINDOWS?'Ctrl, Alt, Shift and Windows':'⌃ ⌥ ⇧ ⌘ and Fn')+'.');
  if(kind==='lock'){
    if(!keys.length)return no('lock-modifier','Hands-free needs an ordinary key','Press a key such as Space, Return or a letter. You press it while holding your dictation key.');
    if(keys.length>1)return no('too-many','Hands-free is one key','Press a single key, such as Space.');
    let name=key(keys[0]).name;if(flags&FN&&FN_TWINS[name])name=FN_TWINS[name];
    const held=parseShortcut(other??'');
    const value=[...modifiers.filter(m=>(flags&~(held?.flags??0)&~FN&m[2])!==0).map(m=>m[0]),name].join('+');
    if(held&&[held.keyCode,held.leader].includes(byName.get(name).code))return no('same','That key is in your dictation key','Hands-free needs a different key. Press another one.');
    return {ok:true,value};
  }
  const canLead=code=>key(code).kind==='free'||CORNER.has(code)||strong(flags);
  let [leader,last]=keys.length===2?keys:[undefined,keys[0]];
  if(leader!==undefined&&!canLead(leader)&&canLead(last))[leader,last]=[last,leader];
  if(WINDOWS&&flags&FN)flags&=~FN;
  const own=last!==undefined&&leader===undefined&&FN_BY_ITSELF.has(last)?flags&~FN:flags;
  const value=[...modifiers.filter(m=>(flags&m[2])!==0).map(m=>m[0]),...(leader!==undefined?[key(leader).name]:[]),...(last!==undefined?[key(last).name]:[])].join('+');
  if(!value)return no('nothing','No keys reached '+NAME+'','Press the keys you want to use.');
  const says=describeShortcut(value).label;
  if(APP_STORE){
    if(leader!==undefined)return no('store-two','Only one key can go with '+add,'Hold '+add+' and press one key, for example ⌥ Space.');
    if(flags&FN)return no('store-fn','This version of '+NAME+' can’t hear Fn','Hold '+add+' and press a key, for example ⌥ Space.');
    if(last===undefined)return no('store-modifier',says+' needs a key with it','Hold '+add+' and press a key, for example ⌥ Space.');
    if(!strong(flags)&&key(last).kind!=='free')return no('typing',says+' is a key you type with','Hold '+add+' with it, for example ⌥ '+label(last)+'.');
  }else if(leader!==undefined&&!canLead(leader))return no('two-typing',says+' would start '+NAME+' while you type','Both keys write letters. Hold '+add+' with one of them, or use the key left of 1 with '+label(last)+'.');
  else if(leader===undefined&&last!==undefined&&!strong(own)&&key(last).kind!=='free'&&!CORNER.has(last))
    return no('typing',says+' is a key you type with',NAME+' would start each time you use it. Hold '+add+' with it, for example '+(WINDOWS?'Ctrl + Alt + ':'⌃ ⌥ ')+label(last)+'.');
  const only=WINDOWS?CONTROL:COMMAND;
  for(const code of [leader,last])if(code!==undefined&&flags===only&&Object.hasOwn(BASIC,key(code).name))
    return no('basic',main+(WINDOWS?' + ':' ')+label(code)+' '+BASIC[key(code).name]+' everywhere',NAME+' would take that away from every app. Hold '+(WINDOWS?'Alt':'⌥')+' as well, or press other keys.');
  if(WINDOWS&&last!==undefined&&((key(last).name==='L'&&flags&COMMAND)||(key(last).name==='ForwardDelete'&&(flags&(CONTROL|ALT))===(CONTROL|ALT))))
    return no('reserved','Windows keeps '+says+' for itself',(key(last).name==='L'?'It locks this PC':'It opens the security screen')+', and no app can change that. Press other keys.');
  const lock=parseShortcut(other??'');
  if(!APP_STORE&&lock?.keyCode!==undefined&&lock?.keyCode!==null&&[leader,last].includes(lock.keyCode))return no('same',label(lock.keyCode)+' is your hands-free key','Press other keys, or change the hands-free key first.');
  return {ok:true,value,...(typedKey(key(last),leader,flags)?{note:leader===undefined?'Hold it to talk. A quick tap still types '+label(last)+'.':'Hold both to talk. A quick tap still types them.'}
    :flags===SHIFT&&last===undefined?{note:NAME+' also shows for a moment each time you hold Shift for a capital.'}
    :!WINDOWS&&flags===CONTROL&&last===undefined?{note:'If macOS offers its own Dictation when you press ⌃ twice, click Don’t Ask Again or turn it off in System Settings → Keyboard.'}:{})};
}
function judgeShortcut(value,kind='hold',other=null){
  const p=parseShortcut(value);
  return p?judgeCandidate({kind,flags:p.flags,keys:[p.leader,p.keyCode].filter(Number.isInteger)},other):{ok:false,reason:'unknown',title:NAME+' can’t use that key',text:'Press another key.'};
}
const electronNames={Command:'Super',Backquote:'`',Minus:'-',Equal:'=',BracketLeft:'[',BracketRight:']',Backslash:'\\',Semicolon:';',Quote:"'",Comma:',',Period:'.',Slash:'/',Delete:'Backspace',ForwardDelete:'Delete',Help:'Insert',KeypadDecimal:'numdec',KeypadMultiply:'nummult',KeypadAdd:'numadd',KeypadDivide:'numdiv',KeypadSubtract:'numsub',PrintScreen:'PrintScreen',ScrollLock:'Scrolllock'};
function accelerator(value){
  const p=parseShortcut(value);if(!p||p.keyCode===null||p.leader!==undefined||p.typed)return null;
  const name=byCode.get(p.keyCode).name;
  const last=electronNames[name]??(/^Keypad\d$/.test(name)?'num'+name.slice(-1):['letter','edit'].includes(byCode.get(p.keyCode).kind)||/^(F\d+|Home|End|PageUp|PageDown)$/.test(name)?name:null);
  return last?[...modifiers.filter(m=>(p.flags&m[2])!==0).map(m=>electronNames[m[0]]??m[0]),last].join('+'):null;
}
module.exports={DEFAULT_SHORTCUT,DEFAULT_LOCK_KEY,BACKUP_SHORTCUT,validShortcut,validLockKey,parseShortcut,fromDomKey,fromNative,describeShortcut,describePressed,judgeCandidate,judgeShortcut,setLayout,accelerator,allMask,keyTable:table,FN_BY_ITSELF,FN_TWINS};
