'use strict'
// Only the local world fixture and narrow read-only host adapters use this file.
// Product code owns capability validation, test-run, save, mode/identity and dispatch.
const paper='paper-sample', modelKey='motion/roles', label='Paper Motion', term='Paper References'
const vendors=['a','b'].map(letter=>({
  key:'paper-'+letter, name:'Paper '+letter.toUpperCase(), enabled:true, authType:'none',
  baseUrlHint:'https://'+letter+'.example.test',
  assetIngestion:{strategy:'upload-multipart',endpoint:'https://'+letter+'.example.test/upload',fileField:'file',urlPath:'url',accepts:['image','video'],visibility:'provider-private'},
  meta:{customCallOnly:true},
}))
const [A,B]=vendors
const prompt='Paper sample animate the two stills'
const script="return (await request({method:'POST',url:'/manual',body:{model,modeId,taskKind,prompt,images:references.images,videos:references.videos}})).video_url"
const mode='manual', taskKind='image_to_video'
const meta={customCapabilityContract:{
  version:1,kind:'video',defaultModeId:mode,transportTaskKind:taskKind,
  modes:[{id:mode,intent:'character',vendorTerm:term,hint:'Animate',slots:[
    {kind:'image_ref',min:0,max:3,label:'Picture'},
    {kind:'video_ref',min:0,max:1,label:'Video'},
  ],params:[],promptRequired:true}],
}}
const fixtures='electron/providerAdapter/__fixtures__/certification-media/'
const inputs=[
  ['cast','image','cast.jpg',fixtures+'valid.jpg'],
  ['frame','image','frame.png',fixtures+'valid.png'],
  ['clip','video','clip.mp4',fixtures+'valid.mp4'],
  ['extra','video','extra.mp4'],
]
function worldSpec(){
  const models=vendors.map(({key:vendorKey})=>({
    vendorKey,modelKey,labelZh:label,kind:'video',enabled:true,meta,
    ...(vendorKey===A.key?{customCall:{modes:{[mode]:{script}}}}:{}),
  }))
  const nodes=inputs.map(([id,type,file],i)=>{
    const result={id:id+'-result',type,url:'nomi-local://asset/'+paper+'/assets/imported/'+file,createdAt:1,previewState:'missing'}
    return {id,kind:type,title:id,prompt:'',categoryId:'shots',status:'success',result,history:[result],
      position:{x:70,y:50+i*195},size:{width:245,height:138},meta:{}}
  })
  const edges=nodes.slice(0,3).map(({id:source},order)=>({id:'edge'+order,source,target:'target',order,mode:'reference'}))
  nodes.push({id:'target',kind:'video',title:'Motion',categoryId:'shots',status:'idle',prompt,
    position:{x:850,y:270},size:{width:316,height:178},meta:{...meta,modelVendor:A.key,modelKey}})
  return {builtinSeeds:false,catalog:{vendors,models},projects:[{id:paper,name:'Paper sample',
    payload:{generationCanvas:{nodes,edges,groups:[],selectedNodeIds:[]}}}]}
}
const failureId='paper-failed'
function failedAttempt(){
  const now=new Date().toISOString()
  return {schemaVersion:1,id:failureId,kind:'http-api-provider',stage:'failed',vendorKey:B.key,vendorName:B.name,
    lineageRootVendorKey:B.key,selectedModelKeys:[modelKey],repairAttempt:0,sourceUrls:[B.baseUrlHint+'/guide'],
    childRunRef:{runId:failureId+'-child',revisionDigest:'local-only'},createdAt:now,updatedAt:now,
    models:[{modelKey,labelZh:label,kind:'video',modes:[{taskKind,state:'failed',attempts:1,selfCheckReason:'no_channel'}]}]}
}
module.exports={A,B,vendors,modelKey,label,term,mode,taskKind,paper,prompt,script,inputs,worldSpec,failureId,failedAttempt}
