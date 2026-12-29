// Inspect real, final, local MP4s. The product computes the expected crop; ffmpeg decodes the files independently.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'

export function verifyFilms({require,framing,media,scene,evidence,regular,digest,guard},results,frames){
  const ffmpeg=require('ffmpeg-static'),probe=require('@ffprobe-installer/ffprobe').path
  const call=(exe,args)=>execFileSync(exe,args,{windowsHide:true,stdio:['ignore','pipe','pipe'],encoding:'utf8',timeout:30000})
  const seen=new Set()
  const items=[]
  for(const file of results){
    guard()
    const {streams}=JSON.parse(call(probe,['-v','error','-select_streams','v:0','-show_entries','stream=codec_name,width,height,duration,avg_frame_rate,nb_frames','-of','json',file]))
    assert.equal(streams.length,1)
    const {width:w,height:h,codec_name:codec,duration,avg_frame_rate:rate,nb_frames:count}=streams[0]
    const aspect=w>h?'16:9':'9:16'
    assert(!seen.has(aspect));seen.add(aspect)
    assert.deepEqual([w,h],w>h?[1280,720]:[720,1280])
    assert.equal(codec,'h264');assert.equal(rate,'30/1');assert.equal(Number(count),360)
    assert(Math.abs(Number(duration)-12)<=1/30)
    const result={aspect,width:w,height:h,rate,count:Number(count),codec,seconds:Number(duration),sha256:digest(file),samples:[]}
    const output=evidence(aspect==='16:9'?'landscape.mp4':'portrait.mp4')
    fs.copyFileSync(file,output,fs.constants.COPYFILE_EXCL)
    assert.equal(digest(regular(output)),result.sha256)
    result.file=path.basename(output)
    // Same one-frame, synchronized SSIM rule as _webMediaScene.mjs:91-106.
    // Importing that file itself would read the separate real-media library and create another world.
    const likeness=(at,input,view)=>{
      const rect=framing.computeFramedRect(view,w,h,720,405)
      const rw=Math.round(rect.width),rh=Math.round(rect.height)
      const x=Math.round(rect.x),y=Math.round(rect.y)
      const sync='trim=end_frame=1,settb=AVTB,setpts=PTS-STARTPTS'
      const final='scale='+w/4+':'+h/4+':flags=area,setsar=1,format=yuv420p'
      const filter=[
        '[0:v]'+sync+','+final+'[film]',
        '[1:v]'+sync+',scale='+rw+':'+rh+',setsar=1,format=yuv420p[object]',
        'color=c=black:s='+w+'x'+h+':r=30,'+sync+'[black]',
        '[black][object]overlay=x='+x+':y='+y+':shortest=1,'+final+'[source]',
        '[film][source]ssim=stats_file=-:shortest=1:repeatlast=0'
      ].join(';')
      const text=call(ffmpeg,['-nostdin','-v','error','-threads','1','-ss',String(at),'-i',output,'-i',input,
        '-filter_complex_threads','1','-an','-lavfi',filter,'-frames:v','1','-f','null','-']).trim()
      assert.equal(text.split(/\r?\n/).length,1)
      const score=Number(/^n:\s*1\b.*\bAll:(-?\d+(?:\.\d+)?)(?:\s|$)/.exec(text)?.[1])
      assert(Number.isFinite(score)&&Math.abs(score)<=1,'No single matching image returned by SSIM')
      return score
    }
    for(const [i,at] of [2,6,10].entries()){
      const view=frames[i][aspect]
      const right=likeness(at,media[i],view)
      const wrong=likeness(at,media[(i+1)%3],view)
      const sample={at,shot:scene[i].file,wrongShot:scene[(i+1)%3].file,right,wrong}
      if(i===1&&aspect==='9:16'){
        sample.noPan=likeness(at,media[i],{...view,offsetX:0,offsetY:0})
        assert(right>sample.noPan,'Portrait is not closer to the saved pan than a centered shot: '+JSON.stringify(sample))
      }
      assert(right>.9&&wrong<.9,'Expected and wrong shots must separate: '+JSON.stringify(sample))
      result.samples.push(sample)
    }
    items.push(result)
  }
  assert.deepEqual([...seen].sort(),['16:9','9:16'])
  return items
}
