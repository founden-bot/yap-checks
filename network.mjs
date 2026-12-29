// Treat an online flag as a hint. Deny requests in Chromium and at the request route.
// Log safe metadata from this controlled synthetic input only, never raw request bodies.
import assert from 'node:assert/strict';
import {report} from './audio.mjs';
export function monitor() {
  const attempts = [];
  const captured = [];
  return {
    attempts,
    observe(req,blocked) {
      const url = new URL(req.url());
      const body = req.postDataBuffer();
      const entry = {method:req.method(),host:url.hostname,path:url.pathname,bytes:body?.length ?? 0};
      if (url.pathname==='/api/track' && body) {
        try {
          const data=JSON.parse(body.toString());
          entry.event=data.event_name;
          entry.fields=Object.keys(data.props || {}).sort();
        } catch { entry.event='unreadable'; }
      }
      captured.push({entry,method:req.method(),content:url.href+' '+(body?.toString() || '')});
      if (blocked) attempts.push(entry);
    },
    verify() {
      report('Attempted requests during the disconnected take, all blocked: '+JSON.stringify(attempts));
      for (const {entry,method,content} of captured) {
        assert(!/yellow|folder|lunch|bicycle|garden|disconnected\.wav|warmup\.wav|clip\.wav|RIFF|audio\/wav|audio\/webm/i.test(content),'Unexpected test material in a request');
        if (method==='GET' || method==='HEAD' || method==='OPTIONS') continue;
        assert.equal(entry.host,'yapapp.cc');
        assert.equal(entry.path,'/api/track');
        assert.equal(method,'POST');
        assert(entry.event && entry.event!=='unreadable','Unexpected body');
        assert(!entry.fields.some(name=>/^(text|transcript|audio|filename|fileName|words)$/.test(name)));
        assert(entry.bytes<4096,'Unexpected body size');
      }
    }
  };
}
