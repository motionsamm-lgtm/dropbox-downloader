// Ported from GOB 1.2.4 mac/Tests/google-drive.test.mjs and extended for 2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import {createDriveClient, discoverGoogleDriveFolder, driveLocalComponent, driveApiMediaRequest, driveUsercontentRequest, classifyDrivePage, parseFolderPage, GoogleDriveError, parseGoogleDriveLink} from '../main/engine/gdrive.mjs';

test('recognizes Drive file/folder/Docs links and preserves link resource keys', () => {
  assert.deepEqual(
    (({id, folder, resourceKey}) => ({id, folder, resourceKey}))(parseGoogleDriveLink('https://drive.google.com/drive/folders/Folder_12345?resourcekey=key_abc')),
    {id:'Folder_12345', folder:true, resourceKey:'key_abc'}
  );
  assert.equal(parseGoogleDriveLink('https://docs.google.com/document/d/File_12345/edit').folder, false);
  assert.equal(parseGoogleDriveLink('https://drive.google.com/open?id=File_12345').id, 'File_12345');
  for (const link of ['http://drive.google.com/file/d/File_12345', 'https://drive.google.com.evil.test/file/d/File_12345',
    'https://drive.google.com/file/d/%2e%2e']) assert.throws(() => parseGoogleDriveLink(link), GoogleDriveError);
});

test('sanitizes Windows-reserved, trailing-dot and unsafe file names', () => {
  assert.equal(driveLocalComponent('CON.txt'), '~reserved-CON.txt');
  assert.match(driveLocalComponent('clip. '), /~002e~0020$/);
  for (const name of ['..', '../escape', 'a\\b', '']) assert.throws(() => driveLocalComponent(name), GoogleDriveError);
});

function fakeDrive({metadata, pages}) {
  const calls=[];
  return {
    calls,
    metadata: async (id, key) => { calls.push(['metadata', id, key]); if (!metadata[id]) throw new GoogleDriveError('missing'); return metadata[id]; },
    listPage: async (id, key, token) => { calls.push(['list', id, key, token]); return pages(id, token); }
  };
}

test('lists every nested page and keeps resource keys and relative folder structure', async () => {
  const drive=fakeDrive({
    metadata:{root__12345:{id:'root__12345',name:'Root',mimeType:'application/vnd.google-apps.folder'},
      nested:{id:'nested_12345',name:'Sub',mimeType:'application/vnd.google-apps.folder',resourceKey:'subkey'},
      movie:{id:'movie_12345',name:'take.mov',mimeType:'video/quicktime',size:'4096',md5Checksum:'a'.repeat(32),resourceKey:'filekey'}},
    pages:(id,token)=> id==='root__12345' && !token ? {files:[
      {id:'nested_12345',name:'Sub',mimeType:'application/vnd.google-apps.folder',resourceKey:'subkey'},
      {id:'movie_12345',name:'one.mp4',mimeType:'video/mp4',size:'123',md5Checksum:'b'.repeat(32),resourceKey:'filekey'}],nextPageToken:'page2'}
      : id==='root__12345' ? {files:[{id:'movie_12345',name:'two.mp4',mimeType:'video/mp4',size:'456'}]}
      : {files:[{id:'movie_12345',name:'take.mov',mimeType:'video/quicktime',size:'4096',resourceKey:'filekey'}]}
  });
  const manifest=await discoverGoogleDriveFolder(parseGoogleDriveLink('https://drive.google.com/drive/folders/root__12345?resourcekey=rootkey'),{client:drive});
  assert.deepEqual(manifest.files.map(x=>x.local),['one.mp4','two.mp4','Sub/take.mov']);
  assert.deepEqual(manifest.files.map(x=>x.size),[123,456,4096]);
  assert.deepEqual(manifest.directories.map(x=>x.local),['Sub']);
  assert.ok(drive.calls.some(c=>c[0]==='list'&&c[1]==='nested_12345'&&c[2]==='subkey'));
});

test('does not report Workspace files as resumable binary downloads', async () => {
  const drive=fakeDrive({metadata:{root__12345:{id:'root__12345',name:'Root',mimeType:'application/vnd.google-apps.folder'}},
    pages:()=>({files:[{id:'doc__12345',name:'Brief',mimeType:'application/vnd.google-apps.document'}]})});
  const result=await discoverGoogleDriveFolder('https://drive.google.com/drive/folders/root__12345',{client:drive});
  assert.equal(result.files[0].state,'Needs export');
  assert.equal(result.files[0].size,0);
});

test('rejects repeated pagination tokens and reports private access without claiming the link is malformed', async () => {
  const repeated=fakeDrive({metadata:{root__12345:{id:'root__12345',name:'Root',mimeType:'application/vnd.google-apps.folder'}},pages:()=>({files:[],nextPageToken:'again'})});
  await assert.rejects(discoverGoogleDriveFolder('https://drive.google.com/drive/folders/root__12345',{client:repeated}),/repeated a folder page/i);
  const request=async()=>new Response(JSON.stringify({error:{message:'login required'}}),{status:403,headers:{'content-type':'application/json'}});
  const client=createDriveClient({apiKey:'test-only',request,sleep:async()=>{}});
  await assert.rejects(client.metadata('file_12345','key',undefined),/Anyone with the link/i);
  const missing=createDriveClient({apiKey:'test-only',request:async()=>new Response(JSON.stringify({error:{message:'not found'}}),{status:404,headers:{'content-type':'application/json'}})});
  await assert.rejects(missing.metadata('file_12345'),/not available publicly.*Anyone with the link/i);
});

test('uses API key and X-Goog-Drive-Resource-Keys header, and retries rate limits', async () => {
  let calls=0;
  const request=async(url,{headers})=>{
    calls++;
    assert.match(url,/key=test-only/);
    assert.equal(headers['X-Goog-Drive-Resource-Keys'],'file_12345/key_123');
    if(calls===1)return new Response('',{status:429,headers:{'retry-after':'1'}});
    return new Response(JSON.stringify({id:'file_12345',name:'clip.mp4',mimeType:'video/mp4',size:'42'}),{headers:{'content-type':'application/json'}});
  };
  const slept=[];
  const client=createDriveClient({apiKey:'test-only',request,sleep:async ms=>slept.push(ms)});
  const result=await client.metadata('file_12345','key_123');
  assert.equal(result.name,'clip.mp4');
  assert.equal(calls,2);
  assert.deepEqual(slept,[1000]);
});

test('builds a balanced Google Drive folder-list field mask', async () => {
  let requested;
  const client=createDriveClient({apiKey:'test-only',request:async url=>{
    requested=new URL(url);
    return new Response(JSON.stringify({files:[]}),{headers:{'content-type':'application/json'}});
  }});
  await client.listPage('folder_12345','resource_key_123');
  const fields=requested.searchParams.get('fields');
  assert.ok(fields.startsWith('nextPageToken,files('));
  assert.equal([...fields].filter(char=>char==='(').length,[...fields].filter(char=>char===')').length);
  assert.match(fields,/targetResourceKey\)\)$/);
});

test('recognizes Drive quota 403s separately from private-link permissions', async () => {
  let calls=0;
  const slept=[];
  const request=async()=>{
    calls++;
    if(calls===1)return new Response(JSON.stringify({error:{message:'Rate Limit Exceeded',errors:[{reason:'userRateLimitExceeded'}]}}),{status:403,headers:{'content-type':'application/json'}});
    return new Response(JSON.stringify({id:'file_12345',name:'clip.mp4',mimeType:'video/mp4',size:'42'}),{headers:{'content-type':'application/json'}});
  };
  const client=createDriveClient({apiKey:'test-only',request,sleep:async ms=>slept.push(ms)});
  const result=await client.metadata('file_12345');
  assert.equal(result.id,'file_12345');
  assert.equal(calls,2);
  assert.deepEqual(slept,[2000]);
});

test('Drive downloads use the public usercontent endpoint; the API media route is only a fallback', () => {
  const file={id:'file_12345',name:'clip.mov',mimeType:'video/quicktime',size:'64',md5Checksum:'c'.repeat(32),resourceKey:'key_123'};
  const primary=new URL(driveUsercontentRequest(file).url);
  assert.equal(primary.origin,'https://drive.usercontent.google.com');
  assert.equal(primary.searchParams.get('id'),'file_12345');
  assert.equal(primary.searchParams.get('export'),'download');
  assert.equal(primary.searchParams.get('confirm'),'t');
  assert.equal(primary.searchParams.get('resourcekey'),'key_123');
  assert.equal(primary.searchParams.get('key'),null);
  const fallback=driveApiMediaRequest(file,{apiKey:'restricted-test-key'});
  const url=new URL(fallback.url);
  assert.equal(url.pathname,'/drive/v3/files/file_12345');
  assert.equal(url.searchParams.get('alt'),'media');
  assert.equal(fallback.headers['X-Goog-Drive-Resource-Keys'],'file_12345/key_123');
  assert.equal(driveApiMediaRequest(file,{apiKey:''}),null);
  assert.throws(()=>driveUsercontentRequest({id:'doc_12345',mimeType:'application/vnd.google-apps.document'}),/binary file/i);
});

test('classifies Drive pages: virus-scan form, quota, automated queries, private', () => {
  const form='<form id="download-form" action="https://drive.usercontent.google.com/download" method="get"><input type="hidden" name="id" value="abc12345"><input type="hidden" name="export" value="download"><input type="hidden" name="confirm" value="t"><input type="hidden" name="uuid" value="u-1&amp;2"></form>';
  const next=new URL(classifyDrivePage(form,'https://drive.usercontent.google.com/download?id=abc12345').next);
  assert.equal(next.searchParams.get('uuid'),'u-1&2');
  assert.equal(next.searchParams.get('confirm'),'t');
  assert.throws(()=>classifyDrivePage('<p>Too many users have viewed or downloaded this file recently.</p>','https://x.test/'),e=>e.kind==='quota');
  assert.throws(()=>classifyDrivePage('<p>Our systems have detected unusual traffic... automated queries</p>','https://x.test/'),e=>e.kind==='rate-limit');
  assert.throws(()=>classifyDrivePage('<a href="https://accounts.google.com/ServiceLogin">Sign in</a>','https://x.test/'),e=>e.kind==='permanent'&&/Anyone with the link/.test(e.message));
  assert.throws(()=>classifyDrivePage('<html>something new</html>','https://x.test/'),e=>e.kind==='unusable');
});

test('reads the public folder page listing used when a build has no Drive key', () => {
  const raw=JSON.stringify([[['id_aaaaa',['root'],'a.mp4','video/mp4',0,null,0,0,0,1,1,null,null,1234]]]).replace(/"/g,'\x22').replace(/\[/g,'\x5b').replace(/\]/g,'\x5d');
  const items=parseFolderPage(`<script>window['_DRIVE_ivd'] = '${raw}';</script>`);
  assert.deepEqual(items.map(i=>[i.id,i.name,i.size]),[['id_aaaaa','a.mp4','1234']]);
  assert.throws(()=>parseFolderPage('<html></html>'),/readable public folder page/);
});
