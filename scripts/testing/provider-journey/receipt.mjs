import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createServer} from 'node:http'
import path from 'node:path'
import fixture from './fixture.cjs'
const {vendors,B,mode,taskKind,modelKey,prompt,inputs}=fixture
const digest=b=>createHash('sha256').update(b).digest('hex')
export async function listen({root,project,ffmpeg,saveFile,step}){
  const assets=path.join(project,'assets','imported')
  fs.mkdirSync(assets,{recursive:true})
  assert.equal(path.relative(assets,fs.realpathSync(assets)),'')
  const originals=inputs.map(([, ,file,from])=>{
    const to=path.join(assets,file)
    if(!from){
      // A second, distinct synthetic clip for the excess-reference case.
      execFileSync(ffmpeg,['-nostdin','-n','-f','lavfi','-i','color=blue:size=160x90:duration=1',
        '-an','-c:v','libx264','-pix_fmt','yuv420p',to],{windowsHide:true,stdio:'ignore'})
      return fs.readFileSync(to)
    }
    const source=path.join(root,from)
    fs.copyFileSync(source,to,fs.constants.COPYFILE_EXCL)
    const data=fs.readFileSync(to)
    assert.equal(digest(data),digest(fs.readFileSync(source)))
    return data
  })
  const hashes=originals.map(digest)
  assert.equal(new Set(hashes).size,4)
  const clips='data:video/mp4;base64,'+originals[2].toString('base64')
  const servers=[], redirects=[], records=[], uploads=[]
  const address=i=>B.baseUrlHint+'/receipt/'+hashes[i]+path.extname(inputs[i][2])
  let phase='initial'
  function enter(next){
    assert.equal(({initial:'trial',trial:'saved',saved:'generation',generation:'limit'})[phase],next)
    phase=next
    step(phase)
  }
  function verify(count){
    assert(uploads.every(x=>x.checked && x.receiver===B.key && x.phase==='generation'))
    assert.deepEqual(uploads.map(x=>x.hash).sort(),count===2?hashes.slice(0,3).sort():[])
    assert.equal(records.length,count,'unexpected local POST count')
    assert.deepEqual(records.map(x=>[x.receiver,x.phase,x.checked]),
      [[B.key,'trial',true],[B.key,'generation',true]].slice(0,count))
  }
  async function close(){
    await Promise.all(servers.map(s=>new Promise(resolve=>{s.close(resolve);s.closeAllConnections()})))
    saveFile('wire.json',{hashes,uploads,records,phase,totals:{
      vendorA:[...uploads,...records].filter(x=>x.receiver===fixture.A.key).length,
      vendorBTrial:records.filter(x=>x.receiver===B.key && x.phase==='trial').length,
      vendorBUploads:uploads.filter(x=>x.receiver===B.key && x.phase==='generation').length,
      vendorBGeneration:records.filter(x=>x.receiver===B.key && x.phase==='generation').length,
      overLimit:[...uploads,...records].filter(x=>x.phase==='limit').length,
    }})
  }
  try{
    for(const vendor of vendors){
      const server=createServer(async(req,res)=>{
        const upload=req.url==='/upload'
        const row={receiver:vendor.key,phase,when:Date.now(),checked:false}
        ;(upload?uploads:records).push(row)
        try{
          assert(req.method==='POST' && !req.headers.authorization && !req.headers.cookie)
          assert(vendor.key===B.key && row.phase===phase)
          const parts=[]
          let length=0
          for await(const chunk of req){length+=chunk.byteLength;assert(length<2**20);parts.push(chunk)}
          const bytes=Buffer.concat(parts)
          if(upload){
            assert.equal(phase,'generation')
            const form=await new Response(bytes,{headers:{'Content-Type':req.headers['content-type']}}).formData()
            const entries=[...form.values()]
            assert.equal(entries.length,1)
            const item=entries[0]
            assert(item instanceof File)
            row.hash=digest(Buffer.from(await item.arrayBuffer()))
            const i=hashes.indexOf(row.hash)
            assert(i>=0 && i<3 && item.type.startsWith(inputs[i][1]+'/'))
            assert.equal(uploads.filter(x=>x.hash===row.hash).length,1)
            row.checked=true
            res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({url:address(i)}))
            return
          }
          assert(req.url==='/manual' && ((phase==='trial'&&records.length===1)||(phase==='generation'&&records.length===2)))
          const body=JSON.parse(bytes.toString('utf8'))
          assert.equal(body.model,modelKey)
          assert.equal(body.taskKind,taskKind)
          assert.equal(body.modeId,mode)
          assert(phase==='trial'?body.prompt==='a red apple rolling on a wooden table, soft daylight':body.prompt.includes(prompt))
          const referenceHash=url=>{
            const index=hashes.findIndex((_,i)=>url===address(i))
            assert(index>=0 && uploads.some(x=>x.hash===hashes[index] && x.checked && x.receiver===vendor.key))
            return hashes[index]
          }
          Object.assign(row,{model:modelKey,taskKind:body.taskKind,mode:body.modeId,
            images:body.images.map(referenceHash),videos:body.videos.map(referenceHash)})
          assert.deepEqual(row.images,phase==='trial'?[]:hashes.slice(0,2))
          assert.deepEqual(row.videos,phase==='trial'?[]:[hashes[2]])
          row.checked=true
          res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({video_url:clips}))
        }catch{
          res.writeHead(409,{'Content-Type':'application/json'}).end('{"error":"fixture mismatch"}')
        }
      })
      await new Promise((ok,bad)=>{server.once('error',bad);server.listen({host:'127.0.0.1',port:0,exclusive:true},ok)})
      servers.push(server)
      redirects.push({from:vendor.baseUrlHint,to:'http://127.0.0.1:'+server.address().port})
    }
    assert.notEqual(redirects[0].to,redirects[1].to)
    return {redirects,verify,enter,close}
  }catch(err){await close();throw err}
}
