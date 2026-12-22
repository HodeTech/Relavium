/** Fixed image-side entry point. Only the host can submit a payload. No shell expansion.
 * Keep PID 1 alive while the child runs. Never relay the project's console stream.
 * A proposal is untrusted input even if the process exits successfully.
 */
export const OFFLINE_ENTRY = String.raw`
const fs=require('node:fs'), os=require('node:os'), cp=require('node:child_process');
const fail=()=>process.exit(125);
const lifetime=setTimeout(fail,15000);
if(process.getuid()!==65534 || process.cwd()!=='/work' ||
 Object.values(os.networkInterfaces()).flat().some(n=>!n.internal)||
 !fs.readFileSync('/proc/self/status','utf8').includes('NoNewPrivs:\t1'))fail();
let line='',running=false;
process.stdin.setEncoding('utf8');
process.stdin.on('end',fail);
process.stdin.on('error',fail);
process.stdin.on('data',chunk=>{
 if(running||line.length+chunk.length>33554432)fail();
 line+=chunk;
 if(!line.endsWith('\n'))return;
 running=true;
 const {argv,files,timeout,packages}=JSON.parse(line);
 line='';
 clearTimeout(lifetime);
 setTimeout(fail,timeout+1000);
 for(const {name,text} of files){
  fs.mkdirSync(require('node:path').dirname(name),{recursive:true});
  fs.writeFileSync(name,text,{flag:'wx',mode:0o600});
 }
 const path='/node_modules/.bin:/usr/local/bin:/usr/bin:/bin';
 if(packages){
  const failed=()=>process.stdout.write(JSON.stringify({installFailed:true,exit:125,omitted:false,changes:[]}),()=>process.exit(125));
  const bodies=new Map(packages.map(item=>[item.path,Buffer.from(item.base64,'base64')]));
  const server=require('node:http').createServer((request,response)=>{
    const body=request.method==='GET'&&bodies.get(request.url);
    if(!body){response.writeHead(404);response.end();return}
    response.writeHead(200,{'content-length':body.length,'content-type':'application/octet-stream','connection':'close'});
    response.end(body);
  });
  server.on('error',fail);
  server.listen(0,'127.0.0.1',()=>{
    const registry='http://127.0.0.1:'+server.address().port+'/';
    const install=cp.spawn('/usr/local/bin/pnpm',['install','--frozen-lockfile','--ignore-scripts','--ignore-pnpmfile','--store-dir=/tmp/store','--fetch-retries=0','--registry='+registry],{
      stdio:'ignore',
      env:{HOME:'/tmp',PATH:'/usr/local/bin:/usr/bin:/bin',CI:'1',COREPACK_ENABLE_NETWORK:'0',npm_config_manage_package_manager_versions:'false',npm_config_registry:registry}
    });
    install.on('error',()=>{});
    install.once('close',code=>{
      server.close(err=>{
        if(err)fail();
        bodies.clear();
        if(code===0)run();else failed();
      });
      server.closeAllConnections();
    });
  });
 }else run();
 function run(){
 const child=cp.spawn(argv[0],argv.slice(1),{
  stdio:'ignore',
  env:{HOME:'/tmp',PATH:packages && argv[0]!=='pnpm' ? '/work/node_modules/.bin:'+path : path,COREPACK_ENABLE_NETWORK:'0',CI:'1',TURBO_TELEMETRY_DISABLED:'1',npm_config_offline:'true'}
 });
 child.on('error',fail);
 child.on('exit',code=>{
  if(code===null)fail();
  const changes=[];
  let omitted=false,encoded=0;
  function candidate(name,before){
   if(name.length>240||changes.length>=8){omitted=true;return}
   try{
    if(fs.realpathSync(name)!=='/work/'+name)throw Error();
    const fd=fs.openSync(name,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    try{
     const st=fs.fstatSync(fd);
     if(!st.isFile()||st.nlink!==1||st.size>16384)throw Error();
     const bytes=Buffer.alloc(16385);
     const size=fs.readSync(fd,bytes);
     if(size!==st.size)throw Error();
     const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes.subarray(0,size));
     if(text!==before){
      const change={name,text};
      encoded+=Buffer.byteLength(JSON.stringify(change));
      if(encoded>192*1024)omitted=true;
      else changes.push(change);
     }
    }finally{fs.closeSync(fd)}
   }catch{omitted=true}
  }
  if(code===0 && argv.includes('format')){
   for(const f of files)if(/\.[cm]?[jt]sx?$/.test(f.name))candidate(f.name,f.text);
  }
  if(code===0 && argv.includes('build')&&fs.existsSync('dist')){
   try{
    if(fs.realpathSync('dist')!=='/work/dist')throw Error();
    const dir=fs.opendirSync('dist');
    try{
     for(let i=0;i<32;i++){
      const item=dir.readSync();if(!item)break;
      if(!item.isFile()||!/^[a-zA-Z0-9_-]+\.(js|cjs|mjs|json|txt|css)$/.test(item.name)){omitted=true;continue}
      candidate('dist/'+item.name);
      if(i===31)omitted=true;
     }
    }finally{dir.closeSync()}
   }catch{omitted=true}
  }
  process.stdout.write(JSON.stringify({exit:code,changes,omitted}),()=>process.exit(code));
 });
 }
});
`;
