/* ============================================================
 * 食Fit · 本地菜品识别引擎 dish-recognizer.js
 * ------------------------------------------------------------
 * 目标：拍菜品 → 本地推理 → Top-K 候选 → 用户确认（候选确认式）
 *
 * 两种推理后端（自动择优）：
 *  1) ONNX 模型：把训练好的 dish-classifier.onnx + dish-labels.json
 *     放到 model/ 目录即自动启用（onnxruntime-web 本地/WASM 推理）。
 *  2) 占位引擎：无模型时用图像颜色/纹理特征与菜品库典型色调做匹配，
 *     仍输出 Top-K 候选，保证双通道与确认流程完整可跑通。
 *
 * 设计原则：识别结果永远是"候选"，由用户最终确认，避免误判直接写入。
 * ============================================================ */
(function(global){
'use strict';

// 高频菜标签表（keyword 映射到菜品库 DISHES 的真实菜；hue 为该菜的典型色调 HSL-H）
// 60 道覆盖外卖库主要分类：地方菜 / 面食粉类 / 盖饭套餐 / 汤粥 / 轻食 / 小吃
var TAGS = [
  // 地方菜 · 川湘重口（暖红/橙）
  {k:'宫保鸡丁',h:24,s:.62,l:.48},{k:'麻婆豆腐',h:8,s:.70,l:.45},{k:'水煮鱼',h:6,s:.72,l:.44},
  {k:'回锅肉',h:18,s:.58,l:.46},{k:'辣子鸡',h:14,s:.68,l:.42},{k:'鱼香肉丝',h:20,s:.55,l:.47},
  {k:'红烧肉',h:16,s:.60,l:.38},{k:'糖醋排骨',h:14,s:.64,l:.44},{k:'水煮牛肉',h:6,s:.70,l:.43},
  {k:'口水鸡',h:12,s:.60,l:.46},{k:'夫妻肺片',h:8,s:.66,l:.42},{k:'麻辣香锅',h:10,s:.72,l:.44},
  // 地方菜 · 清淡/酱香（黄褐/浅）
  {k:'青椒肉丝',h:64,s:.45,l:.45},{k:'香菇滑鸡',h:36,s:.42,l:.48},{k:'可乐鸡翅',h:26,s:.58,l:.40},
  {k:'番茄炒蛋',h:14,s:.62,l:.55},{k:'西红柿鸡蛋',h:14,s:.62,l:.55},{k:'地三鲜',h:34,s:.48,l:.42},
  {k:'干煸豆角',h:70,s:.45,l:.40},{k:'蒜蓉西兰花',h:110,s:.42,l:.42},{k:'上汤娃娃菜',h:52,s:.32,l:.62},
  // 面食粉类
  {k:'牛肉面',h:28,s:.52,l:.44},{k:'拉面',h:34,s:.40,l:.52},{k:'重庆小面',h:12,s:.68,l:.44},
  {k:'酸辣粉',h:10,s:.70,l:.46},{k:'炸酱面',h:28,s:.54,l:.42},{k:'担担面',h:16,s:.62,l:.44},
  {k:'饺子',h:40,s:.24,l:.66},{k:'包子',h:40,s:.20,l:.70},{k:'煎饼',h:36,s:.44,l:.52},
  {k:'炒饭',h:42,s:.42,l:.55},{k:'扬州炒饭',h:42,s:.44,l:.56},{k:'螺蛳粉',h:20,s:.58,l:.45},
  // 盖饭套餐
  {k:'黄焖鸡',h:24,s:.58,l:.42},{k:'咖喱鸡',h:40,s:.62,l:.50},{k:'咖喱',h:40,s:.62,l:.50},
  {k:'盖饭',h:30,s:.48,l:.48},{k:'烤肉饭',h:22,s:.56,l:.42},{k:'鸡排',h:34,s:.50,l:.46},
  // 炸物 / 快餐
  {k:'炸鸡',h:34,s:.56,l:.46},{k:'汉堡',h:32,s:.48,l:.50},{k:'披萨',h:18,s:.56,l:.48},
  {k:'薯条',h:44,s:.58,l:.58},{k:'烤翅',h:26,s:.56,l:.44},{k:'小龙虾',h:8,s:.70,l:.46},
  // 汤粥 / 烧烤
  {k:'烤鱼',h:12,s:.64,l:.42},{k:'烤肉',h:20,s:.58,l:.42},{k:'火锅',h:8,s:.72,l:.44},
  {k:'酸菜鱼',h:46,s:.46,l:.50},{k:'豆腐汤',h:44,s:.22,l:.68},{k:'紫菜蛋花汤',h:48,s:.30,l:.60},
  // 轻食 / 小吃 / 其他
  {k:'沙拉',h:100,s:.44,l:.50},{k:'寿司',h:16,s:.38,l:.58},{k:'麻辣烫',h:10,s:.70,l:.46},
  {k:'铁板',h:24,s:.54,l:.44},{k:'砂锅',h:26,s:.50,l:.44},{k:'冒菜',h:8,s:.72,l:.45},
  // ===== 西式快餐 / 连锁外卖（补 208 类中餐模型覆盖短板）=====
  // 汉堡/三明治/披萨——暖褐/金黄
  {k:'巨无霸',h:30,s:.50,l:.44},{k:'麦辣鸡腿堡',h:26,s:.58,l:.42},{k:'香辣鸡腿堡',h:24,s:.58,l:.42},
  {k:'板烧鸡腿堡',h:30,s:.48,l:.46},{k:'牛肉汉堡',h:28,s:.52,l:.43},{k:'芝士汉堡',h:36,s:.56,l:.48},
  {k:'三明治',h:38,s:.42,l:.55},{k:'鸡肉三明治',h:40,s:.44,l:.52},{k:'热狗',h:28,s:.50,l:.46},
  {k:'披萨',h:18,s:.56,l:.48},{k:'玛格丽特披萨',h:12,s:.52,l:.46},{k:'意面',h:20,s:.48,l:.48},
  {k:'肉酱意面',h:14,s:.54,l:.45},{k:'奶油意面',h:42,s:.36,l:.60},
  // 炸物/小食——金黄/橙
  {k:'麦辣鸡翅',h:28,s:.56,l:.44},{k:'香辣鸡翅',h:26,s:.58,l:.42},{k:'原味鸡',h:34,s:.50,l:.48},
  {k:'炸鸡块',h:38,s:.54,l:.50},{k:'鸡米花',h:36,s:.54,l:.50},{k:'薯条',h:46,s:.60,l:.58},
  {k:'洋葱圈',h:32,s:.52,l:.52},{k:'蛋挞',h:40,s:.48,l:.58},{k:'甜筒',h:38,s:.40,l:.70},
  // 咖啡/饮品——浅褐/米白
  {k:'拿铁',h:28,s:.32,l:.58},{k:'美式咖啡',h:24,s:.36,l:.40},{k:'卡布奇诺',h:30,s:.34,l:.56},
  {k:'奶茶',h:34,s:.38,l:.66},{k:'珍珠奶茶',h:30,s:.42,l:.60},{k:'冰美式',h:26,s:.30,l:.42},
  // 牛排/轻食碗——红褐/绿
  {k:'牛排',h:12,s:.54,l:.40},{k:'菲力牛排',h:10,s:.52,l:.38},{k:'鸡胸肉沙拉',h:96,s:.42,l:.50},
  {k:'寿司卷',h:18,s:.36,l:.58},{k:'三文鱼寿司',h:20,s:.42,l:.55},{k:'饭团',h:40,s:.24,l:.66}
];

// v3.2 可选增强：默认 208 类正式模型；用户开启后切换为 58 道高频菜专项模型
var HF_KEY='shifit_highfreq_model';
var _hfOn=false;
try{_hfOn=localStorage.getItem(HF_KEY)==='1';}catch(e){}
function modelPaths(on){
  var b=on?'model/highfreq/':'model/';
  return {model:b+'dish-classifier.onnx',labels:b+'dish-labels.json',pre:b+'preprocess.json'};
}
var _paths=modelPaths(_hfOn);
var ONNX_MODEL=_paths.model, ONNX_LABELS=_paths.labels, ONNX_PREPROCESS=_paths.pre;
var _ortSession=null, _ortLabels=null, _ortReady=false, _checking=false;
var _pre={inputSize:128,mean:[0.52011104,0.44459117,0.30962785],std:[0.25595631,0.25862494,0.26925405],centerCrop:500};

// ---------- 颜色特征提取（占位引擎核心） ----------
function extractFeatures(canvas){
  var ctx=canvas.getContext('2d');
  var w=canvas.width,h=canvas.height;
  var img;
  try{img=ctx.getImageData(0,0,w,h);}catch(e){return null;}
  var d=img.data,total=0;
  var hs=[0,0,0,0,0,0,0,0,0,0,0,0], // 12 个色相桶
      satSum=0,lightSum=0,edge=0,prev=null;
  // 中心区域加权（盘子边缘多为白背景，降权）
  for(var y=0;y<h;y+=2){
    for(var x=0;x<w;x+=2){
      var cx=(x/w-0.5),cy=(y/h-0.5),rad=Math.sqrt(cx*cx+cy*cy);
      if(rad>0.52)continue; // 忽略边角
      var i=(y*w+x)*4,r=d[i]/255,g=d[i+1]/255,b=d[i+2]/255;
      var mx=Math.max(r,g,b),mn=Math.min(r,g,b),dl=mx-mn;
      var lum=(mx+mn)/2;
      if(dl<0.06||lum>0.93||lum<0.07)continue; // 忽略灰白黑
      var hue=0;
      if(dl>0){
        if(mx===r)hue=60*(((g-b)/dl)%6);
        else if(mx===g)hue=60*(((b-r)/dl)+2);
        else hue=60*(((r-g)/dl)+4);
      }
      if(hue<0)hue+=360;
      var bucket=Math.min(11,Math.floor(hue/30));
      hs[bucket]++;
      satSum+=dl/Math.max(mx,0.01);
      lightSum+=lum;
      total++;
    }
  }
  if(!total)return null;
  var norm=hs.map(function(v){return v/total;});
  return {hueBuckets:norm,sat:satSum/total,light:lightSum/total,dominant:norm.indexOf(Math.max.apply(null,norm))*30+15};
}
function hueDist(a,b){var d=Math.abs(a-b)%360;return d>180?360-d:d;}
function scoreTag(feat,tag){
  // 用标签的典型色相与图像主色相的距离打分
  var hd=hueDist(feat.dominant,tag.h)/180; // 0..1
  // 检查该标签色相落入的桶在图像中的权重
  var tb=Math.min(11,Math.floor(tag.h/30));
  var bucketScore=feat.hueBuckets[tb]||0;
  // 综合：主色相近 + 对应桶有足够像素 + 饱和度接近
  var s=1-hd*0.55 - (1-Math.min(1,bucketScore*2.2))*0.3 - Math.abs(feat.sat-tag.s)*0.2;
  return Math.max(0.02,Math.min(0.97,s));
}

// ---------- 占位识别：特征匹配 → 候选 ----------
function fallbackRecognize(canvas,topK){
  topK=topK||5;
  var feat=extractFeatures(canvas);
  if(!feat)return [];
  var scored=TAGS.map(function(t){return {k:t.k,conf:scoreTag(feat,t)};});
  // 得分归一化拉伸：最高≈92%，最低≈28%，拉开梯度便于用户区分
  var mx=Math.max.apply(null,scored.map(function(x){return x.conf;}));
  var mn=Math.min.apply(null,scored.map(function(x){return x.conf;}));
  var span=Math.max(0.001,mx-mn);
  scored.forEach(function(x){x.conf=0.28+0.64*((x.conf-mn)/span);});
  scored.sort(function(a,b){return b.conf-a.conf;});
  // 去重近似关键词
  var seen={},out=[];
  scored.forEach(function(x){
    var key=x.k.slice(0,2);
    if(seen[key])return;seen[key]=1;out.push(x);
  });
  // 排名衰减：让候选置信度随名次明显递减，便于用户判断优先级
  return out.slice(0,topK).map(function(x,i){
    var conf=Math.round(x.conf*100*Math.pow(0.9,i));
    return {keyword:x.k,confidence:conf,engine:'local-feature',rank:i+1};
  });
}

// ---------- 双引擎融合 + 高频菜聚焦 ----------
// 西式快餐关键词集合：这些词 208 类中餐模型基本无法识别，用占位引擎结果补齐
var WESTERN_SET={};
'巨无霸 麦辣鸡腿堡 香辣鸡腿堡 板烧鸡腿堡 牛肉汉堡 芝士汉堡 三明治 鸡肉三明治 热狗 玛格丽特披萨 意面 肉酱意面 奶油意面 麦辣鸡翅 香辣鸡翅 原味鸡 炸鸡块 鸡米花 洋葱圈 蛋挞 甜筒 拿铁 美式咖啡 卡布奇诺 奶茶 珍珠奶茶 冰美式 牛排 菲力牛排 鸡胸肉沙拉 寿司卷 三文鱼寿司 饭团'.split(' ').forEach(function(k){WESTERN_SET[k]=1;});
var _focusCfg=null; // 高频菜聚焦配置（异步加载一次）
function loadFocusConfig(){
  if(_focusCfg!==null)return Promise.resolve(_focusCfg);
  return fetch('model/focus-config.json').then(function(r){return r.ok?r.json():null;})
    .catch(function(){return null;}).then(function(c){_focusCfg=c||false;return _focusCfg;});
}
function applyFocus(onnxRes){
  // v3.2：58 类增强模型的索引与 208 类聚焦配置不对应，必须跳过聚焦降权
  if(_hfOn)return onnxRes;
  // 对非聚焦类别 logit 置信度降权，提升 59 道高频菜的 Top-K 命中率
  if(!_focusCfg||!_focusCfg.focusIndices)return onnxRes;
  var focus={};_focusCfg.focusIndices.forEach(function(i){focus[i]=1;});
  var pen=_focusCfg.penalty||0.14;
  onnxRes.forEach(function(c){
    // keyword → 标签索引（ONNX 结果 keyword 即中文菜名）
    var idx=-1;
    if(_ortLabels){for(var k in _ortLabels){var v=_ortLabels[k];if((v.name||v)===c.keyword){idx=+k;break;}}}
    if(idx>=0&&!focus[idx])c.confidence=Math.max(1,Math.round(c.confidence*pen));
  });
  return onnxRes;
}
function fuseCandidates(onnxRes,localRes,topK){
  topK=topK||5;
  onnxRes=applyFocus(onnxRes.slice());
  var seen={},out=[];
  // ONNX 结果优先（降权后仍保留）
  onnxRes.forEach(function(c){seen[c.keyword]=1;out.push(c);});
  // 占位引擎补充：仅纳入西式快餐词，且置信度较高者，避免干扰中餐主结果
  localRes.forEach(function(c){
    if(WESTERN_SET[c.keyword]&&!seen[c.keyword]&&c.confidence>=18){
      // 西式词的置信度适度保留(×0.85)，排在真实 ONNX 结果之后更稳妥
      out.push({keyword:c.keyword,confidence:Math.round(c.confidence*0.85),engine:'keyword-west',rank:0});
      seen[c.keyword]=1;
    }
  });
  out.sort(function(a,b){return b.confidence-a.confidence;});
  out=out.slice(0,topK);
  out.forEach(function(c,i){c.rank=i+1;});
  return out;
}
// ---------- ONNX 推理（模型存在时启用） ----------
function loadScript(src){
  return new Promise(function(res,rej){
    var s=document.createElement('script');s.src=src;
    s.onload=function(){res();};s.onerror=function(){rej(new Error('load fail '+src));};
    document.head.appendChild(s);
  });
}
function checkOnnx(){
  if(_checking)return Promise.resolve(_ortReady);
  _checking=true;
  return fetch(ONNX_LABELS,{method:'HEAD'}).then(function(r){
    if(!r.ok)throw new Error('no labels');
    return fetch(ONNX_LABELS).then(function(x){return x.json();});
  }).then(function(labels){
    _ortLabels=labels;
    // 读取模型专用预处理配置（输入尺寸/均值/方差/中心裁剪）
    return fetch(ONNX_PREPROCESS).then(function(r){return r.ok?r.json():null;}).catch(function(){return null;});
  }).then(function(pre){
    if(pre&&pre.inputSize){_pre=pre;}
    // 本地优先加载推理引擎，失败回退 CDN（本地资源随应用打包，离线可用）
    return loadScript('model/ort/ort.min.js').catch(function(){
      return loadScript('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.0/dist/ort.min.js');
    });
  }).then(function(){
    if(!global.ort)throw new Error('ort not loaded');
    // 基于当前页面 URL 构造绝对路径，避免 wasmPaths 相对解析歧义与重复拼接
    var base=location.href.replace(/[?#].*$/,'').replace(/\/[^/]*$/,'/');
    var ortDir=base+'model/ort/';
    var wasmOk=false;
    return fetch(ortDir+'ort-wasm-simd-threaded.wasm',{method:'HEAD'}).then(function(r){
      wasmOk=r.ok;
    }).catch(function(){wasmOk=false;}).then(function(){
      global.ort.env.wasm.wasmPaths = wasmOk ? ortDir : 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.0/dist/';
      global.ort.env.wasm.numThreads=1;
      var modelUrl = wasmOk ? base+ONNX_MODEL : ONNX_MODEL;
      return global.ort.InferenceSession.create(modelUrl);
    });
  }).then(function(sess){
    _ortSession=sess;_ortReady=true;
  }).catch(function(e){
    _ortReady=false;
  }).then(function(){_checking=false;return _ortReady;});
}
function packAndRun(im,S,mean,std,topK){
  var input=new Float32Array(3*S*S);
  for(var i=0;i<S*S;i++){
    for(var ch=0;ch<3;ch++){
      input[ch*S*S+i]=(im[i*4+ch]/255-mean[ch])/std[ch];
    }
  }
  return _ortSession.run({input:new global.ort.Tensor('float32',input,[1,3,S,S])}).then(function(out){
    var logits=out[Object.keys(out)[0]].data;
    var arr=Array.prototype.slice.call(logits).map(function(v,i){return {i:i,v:v};});
    arr.sort(function(a,b){return b.v-a.v;});
    var mx=arr[0].v,exp=arr.map(function(x){return Math.exp(x.v-mx);});
    var sum=exp.reduce(function(a,b){return a+b;},0);
    return arr.slice(0,topK||5).map(function(x,i){
      var conf=Math.round(exp[i]/sum*100);
      var lab=_ortLabels[String(x.i)]||_ortLabels[x.i]||{name:'类别'+x.i};
      return {keyword:lab.name||lab,confidence:conf,engine:'onnx',rank:i+1};
    });
  });
}
function onnxRecognize(canvas,topK){
  return checkOnnx().then(function(ok){
    if(!ok||!_ortSession)return null;
    // 预处理：centerCrop → resize → RGB→NCHW → 数据集归一化（与训练时 transforms 一致）
    var S=_pre.inputSize||128, mean=_pre.mean||[0.5201,0.4446,0.3096], std=_pre.std||[0.2560,0.2586,0.2693];
    var crop=_pre.centerCrop||0;
    var c=document.createElement('canvas');c.width=c.height=S;
    var cx=c.getContext('2d');
    if(crop>0){
      // 模拟 torchvision CenterCrop(crop)：居中裁剪，不足处补黑边
      var sx=(canvas.width-crop)/2, sy=(canvas.height-crop)/2;
      var cs=Math.min(crop,Math.max(canvas.width,canvas.height));
      sx=(canvas.width-cs)/2; sy=(canvas.height-cs)/2;
      var c0=document.createElement('canvas');c0.width=c0.height=crop;
      var x0=c0.getContext('2d');x0.fillStyle='#000';x0.fillRect(0,0,crop,crop);
      x0.drawImage(canvas,sx,sy,cs,cs,0,0,crop,crop);
      cx.drawImage(c0,0,0,S,S);
    }else{
      cx.drawImage(canvas,0,0,S,S);
    }
    return packAndRun(cx.getImageData(0,0,S,S).data,S,mean,std,topK);
  }).catch(function(){return null;});
}

// ---------- 公开 API ----------
var DishRecognizer={
  /** 标签表（关键词） */
  tags:function(){return TAGS.map(function(t){return t.k;});},
  /** 是否可用 ONNX 后端 */
  hasOnnx:function(){return _ortReady;},
  /** 当前是否启用高频菜增强模型 */
  isHighfreq:function(){return _hfOn;},
  /**
   * v3.2 切换识别模型：true=58 类高频菜增强（实验性），false=208 类正式模型
   * 切换会重置推理会话并重新加载对应标签/预处理；返回 Promise<boolean>
   */
  setModelMode:function(on){
    on=!!on;
    try{localStorage.setItem(HF_KEY,on?'1':'0');}catch(e){}
    if(on===_hfOn&&_ortReady)return Promise.resolve(true);
    _hfOn=on;
    var p=modelPaths(on);
    ONNX_MODEL=p.model; ONNX_LABELS=p.labels; ONNX_PREPROCESS=p.pre;
    _ortSession=null; _ortLabels=null; _ortReady=false; _checking=false;
    _pre={inputSize:128,mean:[0.52011104,0.44459117,0.30962785],
          std:[0.25595631,0.25862494,0.26925405],centerCrop:0};
    _focusCfg=null; loadFocusConfig();
    return checkOnnx();
  },
  /** 主动探测模型（可在页面加载时调用） */
  prepare:function(){loadFocusConfig();return checkOnnx();},
  /**
   * 识别图片，返回 Top-K 候选（候选确认式）
   * @param {File|Blob|HTMLCanvasElement} src 图片源
   * @param {number} topK 候选数
   * @returns {Promise<Array<{keyword,confidence,engine,rank}>>}
   */
  recognize:function(src,topK){
    return new Promise(function(res){
      function toCanvas(img){
        return new Promise(function(rs){
          // 保留较高分辨率，确保 ONNX 路径的 CenterCrop(500) 与原图等价
          var max=1500,w=img.width||img.naturalWidth,h=img.height||img.naturalHeight;
          var sc=Math.min(1,max/Math.max(w,h));
          var c=document.createElement('canvas');c.width=Math.round(w*sc);c.height=Math.round(h*sc);
          c.getContext('2d').drawImage(img,0,0,c.width,c.height);rs(c);
        });
      }
      var p;
      if(src instanceof HTMLCanvasElement){p=Promise.resolve(src);}
      else{
        var url=URL.createObjectURL(src),img=new Image();
        p=new Promise(function(rs,rj){img.onload=function(){URL.revokeObjectURL(url);rs(img);};img.onerror=rj;img.src=url;}).then(function(){return toCanvas(img);});
      }
      p.then(function(canvas){
        // 双引擎融合：ONNX(208类中餐为主) + 占位引擎关键词(含西式快餐)
        // 两者互补——ONNX 擅长中餐，占位关键词补齐 208 类之外的西式/连锁菜
        return onnxRecognize(canvas,topK).then(function(onnxRes){
          var localRes=fallbackRecognize(canvas,topK)||[];
          if(!onnxRes||!onnxRes.length)return localRes; // ONNX 失败 → 纯占位
          return fuseCandidates(onnxRes,localRes,topK); // 都可用 → 融合
        });
      }).then(res).catch(function(){res([]);});
    });
  }
};

global.DishRecognizer=DishRecognizer;
})(typeof window!=='undefined'?window:globalThis);
