const defaults=require('./hotkey-defaults.json');
const APP_STORE=process.mas===true;
const WINDOWS=process.platform==='win32';
const DEFAULT_SHORTCUT=APP_STORE?defaults.appStoreHold:WINDOWS?defaults.windowsHold:defaults.hold, DEFAULT_LOCK_KEY=defaults.lock;
const BACKUP_SHORTCUT=defaults.windowsBackup;
const FN=1<<23;
const modifiers=[['Control','⌃',1<<18],['Alt','⌥',1<<19],['Shift','⇧',1<<17],['Command','⌘',1<<20],['Fn','Fn',FN]];
const windowsNames={Control:'Ctrl',Alt:'Alt',Shift:'Shift',Command:'Win',Fn:'Fn'};
const keys={A:0,S:1,D:2,F:3,H:4,G:5,Z:6,X:7,C:8,V:9,B:11,Q:12,W:13,E:14,R:15,Y:16,T:17,'1':18,'2':19,'3':20,'4':21,'6':22,'5':23,'9':25,'7':26,'8':28,'0':29,O:31,U:32,I:34,P:35,Return:36,L:37,J:38,K:40,N:45,M:46,Space:49,F1:122,F2:120,F3:99,F4:118,F5:96,F6:97,F7:98,F8:100,F9:101,F10:109,F11:103,F12:111,Left:123,Right:124,Down:125,Up:126};
const allMask=modifiers.reduce((v,m)=>v|m[2],0);
function parseShortcut(value){
 if(typeof value!=='string')return null;
 const parts=value.split('+');let keyCode=null,flags=0;
 for(const part of parts){const mod=modifiers.find(m=>m[0]===part);if(mod){if(flags&mod[2])return null;flags|=mod[2];}else if(keyCode===null&&Object.hasOwn(keys,part))keyCode=keys[part];else return null;}
 if(!flags&&keyCode===null)return null;
 return {keyCode,flags};
}
function validShortcut(value){const p=parseShortcut(value);return !!p&&!!p.flags&&(!APP_STORE||(p.keyCode!==null&&!(p.flags&FN)))&&(!WINDOWS||!(p.flags&FN));}
function validLockKey(value){const p=parseShortcut(value);return !!p&&p.keyCode!==null&&(!WINDOWS||!(p.flags&FN));}
function fromNative(event){
 if(!event||!Number.isInteger(event.flags))return null;
 const parts=modifiers.filter(m=>(event.flags&m[2])!==0).map(m=>m[0]);
 if(event.keyCode!==null){const entry=Object.entries(keys).find(([,code])=>code===event.keyCode);if(!entry)return null;parts.push(entry[0]);}
 return parts.join('+')||null;
}
function describeShortcut(value){
 const parts=value.split('+');
 if(WINDOWS){const words=parts.map(p=>windowsNames[p]||p);return{label:words.join(' + '),name:words.join(' + '),keys:words};}
 const symbols=parts.map(p=>modifiers.find(m=>m[0]===p)?.[1]||p);
 return{label:symbols.join(' '),name:parts.map(p=>p==='Alt'?'Option':p).join(' + '),keys:symbols};
}
module.exports={DEFAULT_SHORTCUT,DEFAULT_LOCK_KEY,BACKUP_SHORTCUT,validShortcut,validLockKey,parseShortcut,fromNative,describeShortcut,allMask};
