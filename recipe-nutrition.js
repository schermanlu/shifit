/* ============================================================
 * 食Fit · 菜谱营养分析引擎（基于 USDA FoodData Central）
 * 把自炊菜谱的食材文本(ingr)解析为 USDA 食材，按估计用量汇总
 * 出宏量 + 微量营养素，给出相对每日参考值的分析与建议。
 * 依赖：usda-foods.js（USDA_FOODS / USDA_CATS）
 * 说明：食材用量为估算值，烹饪损耗/用油/份量会导致差异，仅供营养参考。
 * ============================================================ */
(function(global){
  'use strict';

  // 成人每日参考值（DRV，用于占比如重；中国居民膳食营养素参考摄入量近似值）
  var DRV={fiber:25,ca:800,fe:12,mg:330,k:2000,vitc:100,vita:800,vitd:10,vitb6:1.4,vitb12:2.4,niacin:14,phos:720,zn:12.5};

  // 中文常见别名/简称 → USDA 食材 cn（覆盖菜谱高频词）
  var ALIAS={
    // 辛香调味
    '蒜':'大蒜','蒜末':'大蒜','蒜蓉':'大蒜','蒜粉':'大蒜','蒜瓣':'大蒜','姜':'生姜','姜丝':'生姜','姜泥':'生姜','姜蒜':'生姜',
    '葱':'小葱','葱花':'小葱','香葱':'小葱','大葱':'大葱','红葱头':'红葱头','洋葱':'洋葱',
    '盐':'食盐','糖盐':'白糖','白糖':'白糖','糖':'白糖','红糖':'红糖','冰糖':'冰糖','蜂蜜':'蜂蜜',
    '生抽':'酱油','老抽':'酱油','酱油膏':'酱油','蒸鱼豉油':'酱油','低钠酱油':'酱油','味极鲜':'酱油','酱油':'酱油',
    '醋':'白醋','白醋':'白醋','陈醋':'白醋','香油':'芝麻油','麻油':'芝麻油','芝麻油':'芝麻油',
    '豆瓣酱':'豆瓣酱','蚝油':'蚝油','番茄酱':'番茄酱','芝麻酱':'芝麻酱','麻酱':'芝麻酱','花生酱':'花生酱',
    '黑胡椒':'黑胡椒','黑胡椒粉':'黑胡椒','白胡椒':'白胡椒粉','白胡椒粉':'白胡椒粉','胡椒粉':'黑胡椒',
    '孜然':'孜然','孜然粉':'孜然','五香粉':'五香粉','八角':'八角','干辣椒':'干辣椒','辣椒粉':'干辣椒','辣椒':'干辣椒',
    '料酒':'料酒','味醂':'料酒','味噌':'味噌','淀粉':'玉米淀粉','生粉':'玉米淀粉','玉米淀粉':'玉米淀粉','红薯淀粉':'红薯淀粉',
    '橄榄油':'橄榄油','花生油':'花生油','菜籽油':'菜籽油','玉米油':'玉米油','大豆油':'大豆油','椰子油':'椰子油',
    '喷雾油':'橄榄油','油':'橄榄油','黄油':'黄油','椒盐粉':'食盐','烧烤料':'五香粉','五香':'五香粉',
    '烟熏红椒粉':'红椒','迷迭香':'迷迭香','罗勒':'罗勒','咖喱粉':'咖喱粉','芥末':'芥末','肉桂粉':'肉桂粉',
    // 肉禽水产
    '鸡胸':'鸡胸肉','鸡胸肉':'鸡胸肉','鸡腿':'鸡腿肉','去骨鸡腿':'鸡腿肉','去骨鸡腿排':'鸡腿肉','鸡腿排':'鸡腿肉','鸡翅':'鸡翅',
    '鸡肉':'鸡胸肉','鸡丁':'鸡胸肉','鸡片':'鸡胸肉','鸡排':'鸡胸肉','鸡块':'鸡腿肉','鸡丝':'鸡胸肉',
    '瘦肉':'猪里脊','肉末':'猪里脊','猪绞肉':'猪里脊','猪肉':'猪里脊','猪排':'猪里脊','里脊':'猪里脊','五花':'五花肉',
    '牛肉':'牛肉','牛肉末':'牛肉','牛排':'牛里脊','牛柳':'牛里脊','牛里脊':'牛里脊','牛腩':'牛腩',
    '鱼肉':'鳕鱼','鱼片':'鳕鱼','鱼块':'鳕鱼','虾球':'虾仁',
    '鸭':'鸭肉','鸭肉':'鸭肉','鹅':'鹅肉','鹅肉':'鹅肉','土鸡':'鸡腿肉','鸽':'鸽肉','鹌鹑':'鹌鹑肉','鹿肉':'鹿肉',
    '排骨':'猪排骨','猪排骨':'猪排骨','五花肉':'五花肉','虾':'虾仁','鲜虾':'虾仁','虾仁':'虾仁','鲜虾仁':'虾仁',
    '蟹柳':'蟹肉','蟹肉':'蟹肉','鱼片':'鲷鱼','鲷鱼片':'鲷鱼','三文鱼':'三文鱼','鲈鱼':'鲈鱼','金枪鱼罐头':'金枪鱼',
    '巴沙鱼':'鳕鱼','龙利鱼':'鳕鱼','培根':'培根','午餐肉':'午餐肉','香肠':'香肠','虾皮':'虾皮',
    // 蛋奶豆
    '鸡蛋':'鸡蛋','蛋':'鸡蛋','蛋清':'蛋清','蛋白':'蛋清','蛋黄':'蛋黄','咸鸭蛋':'咸鸭蛋','皮蛋':'皮蛋',
    '无糖酸奶':'酸奶','希腊酸奶':'希腊酸奶','酸奶':'酸奶','无糖牛奶':'牛奶','牛奶':'牛奶','脱脂牛奶':'脱脂牛奶',
    '奶酪':'奶酪','帕玛森':'奶酪','马苏里拉':'马苏里拉','嫩豆腐':'嫩豆腐','豆腐':'豆腐','板豆腐':'豆腐','老豆腐':'豆腐','北豆腐':'豆腐',
    '豆浆':'豆浆','腐竹':'腐竹','豆皮':'豆腐皮','鹰嘴豆':'鹰嘴豆','毛豆':'毛豆','黑豆':'黑豆','红豆':'红豆','绿豆':'绿豆',
    // 蔬菜菌菇
    '西兰花':'西兰花','花椰菜':'菜花','菜花':'菜花','菠菜':'菠菜','生菜':'生菜','大白菜':'大白菜','白菜':'大白菜','小白菜':'小白菜',
    '青菜':'小白菜','油菜':'油菜','包菜':'圆白菜','圆白菜':'圆白菜','卷心菜':'圆白菜','番茄':'番茄','西红柿':'番茄','圣女果':'圣女果',
    '黄瓜':'黄瓜','胡萝卜':'胡萝卜','白萝卜':'白萝卜','心里美萝卜':'心里美萝卜','茄子':'茄子','青椒':'青椒','彩椒':'红椒','红椒':'红椒',
    '尖椒':'青椒','南瓜':'南瓜','贝贝南瓜':'南瓜','冬瓜':'冬瓜','苦瓜':'苦瓜','西葫芦':'西葫芦','丝瓜':'西葫芦',
    '莲藕':'莲藕','藕':'莲藕','芦笋':'芦笋','秋葵':'秋葵','玉米':'玉米','玉米粒':'玉米','玉米笋':'玉米笋',
    '土豆':'土豆','马铃薯':'土豆','红薯':'红薯','紫薯':'红薯','山药':'山药','铁棍山药':'山药','芋头':'芋头',
    '香菇':'香菇','蘑菇':'蘑菇','杏鲍菇':'平菇','平菇':'平菇','金针菇':'金针菇','木耳':'木耳','黑木耳':'木耳',
    '海带':'海带','紫菜':'紫菜','豆芽':'豆芽','黄豆芽':'豆芽','竹笋':'竹笋','韭菜':'韭菜','韭黄':'韭黄','芹菜':'芹菜',
    '空心菜':'空心菜','油麦菜':'油麦菜','茼蒿':'茼蒿','芥蓝':'芥蓝','莴笋':'莴笋','百合':'百合','百合干':'百合',
    // 谷薯主食
    '米饭':'米饭','大米':'米饭','隔夜米饭':'米饭','白米饭':'米饭','糙米':'糙米饭','糙米饭':'糙米饭','小米':'小米','燕麦':'燕麦片',
    '饭':'米饭','盖饭':'米饭','炒饭':'米饭','烩饭':'米饭','拌饭':'米饭','米粉':'米粉','米线':'米粉','河粉':'米粉',
    '燕麦片':'燕麦片','麦片':'燕麦片','玉米片':'玉米','藜麦':'藜麦','三色藜麦':'藜麦','荞麦面':'荞麦面','面条':'面条','面':'面条',
    '拉面':'面条','拌面':'面条','炒面':'面条','汤面':'面条','意面':'意大利面','意大利面':'意大利面','粉丝':'粉丝',
    '年糕':'年糕','全麦面包':'全麦面包','面包':'全麦面包','吐司':'全麦面包','手抓饼':'全麦手抓饼',
    '全麦手抓饼':'全麦手抓饼','面粉':'小麦粉','小麦粉':'小麦粉','全麦粉':'全麦粉','红薯粉':'红薯淀粉',
    // 水果坚果
    '苹果':'苹果','香蕉':'香蕉','橙子':'橙子','橘子':'橘子','蓝莓':'蓝莓','草莓':'草莓','猕猴桃':'猕猴桃','牛油果':'牛油果',
    '柠檬':'柠檬','青柠':'青柠','葡萄':'葡萄','西瓜':'西瓜','芒果':'芒果','菠萝':'菠萝','梨':'梨','桃':'桃',
    '圣女果':'圣女果','红枣':'黑枣','桂圆':'龙眼','坚果':'核桃','混合坚果':'核桃','核桃':'核桃','杏仁':'杏仁',
    '腰果':'腰果','花生':'花生','芝麻':'芝麻','白芝麻':'芝麻','黑芝麻':'黑芝麻','奇亚籽':'奇亚籽','亚麻籽':'亚麻籽',
    '南瓜子':'南瓜子','葵花籽':'葵花籽','板栗':'栗子','栗子':'栗子'
  };

  // 用量估算基础克重（每100g营养换算用）
  var BASE={谷薯:120,肉禽:110,水产蛋:90,奶豆:100,蔬菜:140,水果:100,坚果种子:15,油脂调味:8};
  // 是否调味/辛香类（用量按小份计）。注意排除"无糖/低钠"等修饰词与"洋葱"这类主料蔬菜
  function isSeason(raw,food){
    if(food.cat==='油脂调味')return true;
    var s=String(raw||'').replace(/无糖|低糖|低钠|无盐|全脂|脱脂|低脂|有机/g,'');
    if(/蒜|姜/.test(s))return true;
    if(/葱/.test(s)&&!/洋葱/.test(s))return true;
    return /盐|糖|蜂蜜|酱油|生抽|老抽|蚝油|醋|豆瓣酱|番茄酱|芝麻酱|麻酱|料酒|味醂|味噌|淀粉|生粉|胡椒|孜然|五香|八角|干辣椒|辣椒粉|迷迭香|咖喱|芥末|肉桂|油$|黄油|喷雾油|椒盐|烧烤料/.test(s);
  }

  var _map=null;
  // 懒加载映射（运行时 USDA_FOODS 已就绪；顶层 const 不挂 window，需用标识符直接引用）
  function buildMap(){
    if(_map)return _map;
    _map={};
    if(typeof USDA_FOODS!=='undefined'){
      USDA_FOODS.forEach(function(f){_map[f.cn]=f;});
    }
    return _map;
  }
  function lookup(cn){return buildMap()[cn]||null;}

  // 去掉数量/单位词，返回核心食材名
  function coreWord(raw){
    return String(raw||'').replace(/\d+(\.\d+)?\s*(克|g|个|只|片|块|根|勺|小勺|大勺|ml|毫升|份|把|颗|粒|杯|碗|条|瓣|头|张|袋|盒)/gi,'').trim();
  }
  // 解析数量（个/只/枚），用于鸡蛋等按个计
  function qtyOf(raw){
    var m=String(raw||'').match(/(\d+)\s*(个|只|枚|颗|粒)/);return m?(+m[1]):0;
  }
  // 食材文本 → USDA 食材对象
  function findFood(raw){
    var w=coreWord(raw);if(!w)return null;
    if(ALIAS[w])return lookup(ALIAS[w]);
    var m=buildMap();
    if(m[w])return m[w];
    // 最长包含匹配（如"有机西兰花"→"西兰花"，"无糖酸奶"→已走别名）
    var best='';
    for(var k in ALIAS){if(w.indexOf(k)>=0&&k.length>best.length){best=k;}}
    if(best)return lookup(ALIAS[best]);
    for(var c in m){if(w.indexOf(c)>=0&&c.length>best.length){best=c;}}
    if(best)return m[best];
    return null;
  }
  // 菜品分类 → 主食/基底食材（用于外卖菜无食材清单时推断）
  var CAT_BASE={
    '盖饭套餐':['米饭'],'面食粉类':['面条'],'沙拉轻食':['生菜'],'汤粥':['米饭'],
    '披萨汉堡':['全麦面包'],'小吃':['小麦粉'],'甜品':['牛奶'],'饮品':['牛奶'],'地方菜':[]
  };
  // 忌口/过敏原标签 → 代表食材（推断，非精确）
  var TAG_FOOD={pork:'猪里脊',beef:'牛肉',chicken:'鸡胸肉',seafood:'虾仁',dairy:'牛奶',egg:'鸡蛋',soy:'豆腐',mushroom:'香菇',gluten:'小麦粉',peanut:'花生',sesame:'芝麻'};

  // 从菜名中扫描食材：按词长降序、防重叠，返回 [{cn,word,food,pos}]
  function scanName(name){
    var s=String(name||''),map=buildMap(),hits=[],used=[];
    if(!s)return hits;
    // 收集候选词：别名 + USDA 食材名，按长度降序（长词优先，避免"鸡"抢"鸡胸肉"）
    var cand=[];
    for(var k in ALIAS){if(k.length>=2&&k.length<=6)cand.push({w:k,cn:ALIAS[k]});}
    for(var c in map){if(c.length>=2&&c.length<=6&&!ALIAS[c])cand.push({w:c,cn:c});}
    cand.sort(function(a,b){return b.w.length-a.w.length;});
    cand.forEach(function(x){
      if(!map[x.cn])return;
      var pos=s.indexOf(x.w);
      while(pos>=0){
        var end=pos+x.w.length,overlap=false;
        for(var i=0;i<used.length;i++){if(pos<used[i][1]&&end>used[i][0]){overlap=true;break;}}
        if(!overlap){used.push([pos,end]);hits.push({cn:x.cn,word:x.w,food:map[x.cn],pos:pos});return;}
        pos=s.indexOf(x.w,pos+1);
      }
    });
    hits.sort(function(a,b){return a.pos-b.pos;});
    return hits;
  }
  // 外卖菜：由 菜名扫描 + 分类基底 + 忌口标签 推断食材文本
  function inferIngredients(dish){
    var parts=[],seen={};
    scanName(dish.name||'').forEach(function(h){
      if(!seen[h.cn]){seen[h.cn]=1;parts.push({cn:h.cn,word:h.word,infer:'菜名'});}
    });
    // 分类基底（若无同类主料则补充）
    (CAT_BASE[dish.cat]||[]).forEach(function(cn){
      if(seen[cn]||!buildMap()[cn])return;
      var f=buildMap()[cn];
      var hasSame=parts.some(function(p){var pf=buildMap()[p.cn];return pf&&pf.cat===f.cat;});
      if(!hasSame){seen[cn]=1;parts.push({cn:cn,word:cn,infer:'分类'});}
    });
    // 忌口标签补充（已有同类则跳过；用量为辅助性小份）
    (dish.ing||[]).forEach(function(tag){
      var cn=TAG_FOOD[tag];
      if(!cn||seen[cn]||!buildMap()[cn])return;
      var f=buildMap()[cn];
      var hasSame=parts.some(function(p){var pf=buildMap()[p.cn];return pf&&pf.cat===f.cat;});
      if(hasSame)return;
      seen[cn]=1;
      parts.push({cn:cn,word:cn,g:(f.cat==='谷薯'?30:(f.cat==='油脂调味'?5:60)),infer:'标签'});
    });
    return parts;
  }

  // 估算用量克数
  function gramsFor(raw,food,mainIdx){
    var w=String(raw||'');
    var qty=qtyOf(w);
    if(qty&&(food.cn==='鸡蛋'||food.cn==='鹌鹑蛋'||food.cn==='咸鸭蛋'||food.cn==='皮蛋')){
      return Math.min(qty,6)*50;
    }
    if(isSeason(w,food)){
      if(/盐|椒盐/.test(w))return 1;                 // 一盘菜用盐约1g
      if(/油|黄油/.test(w))return 8;                 // 烹调油约8g
      if(/酱油|生抽|老抽|蚝油|豆瓣酱|番茄酱|芝麻酱|麻酱/.test(w))return 8;
      if(/醋|料酒|味醂|味噌/.test(w))return 8;
      if(/糖|蜂蜜/.test(w))return 4;
      if(/淀粉|生粉/.test(w))return 5;
      return 2; // 蒜/姜/葱/胡椒/孜然等辛香，用量很小
    }
    var base=BASE[food.cat]||100;
    // 前两个主食材足量，其余按辅料略减
    if(mainIdx===0)return Math.round(base*1.2);
    if(mainIdx===1)return base;
    return Math.round(base*0.7);
  }

  // 营养字段清单
  var FIELDS=['kcal','p','c','f','fiber','sugar','sodium','ca','fe','mg','k','vitc','vita','vitd','vitb6','vitb12','niacin','phos','zn'];

  // 核心：分析一道菜谱（自炊有食材清单；外卖菜由菜名/分类/标签推断）
  function analyze(dish){
    var res={dish:dish,items:[],sum:{},matched:0,totalWords:0,score:0,grade:'',advice:[],mode:'ingr'};
    FIELDS.forEach(function(k){res.sum[k]=0;});
    var words;
    if(dish&&dish.ingr){
      // 自炊菜：食材清单文本
      words=dish.ingr.split(/[、,，\/\s]+/).filter(Boolean).map(function(w){return {word:w,cn:null};});
      res.mode='ingr';
    }else{
      // 外卖菜：菜名扫描 + 分类基底 + 忌口标签推断
      words=inferIngredients(dish||{});
      res.mode='name';
    }
    res.totalWords=words.length;
    var seen={},mainIdx=0;
    words.forEach(function(x){
      var w=x.word,food=x.cn?buildMap()[x.cn]:findFood(w);
      if(!food)return;
      // 同一食材重复只计一次（取较大用量）
      var g=x.g||gramsFor(w,food,mainIdx);
      if(seen[food.cn]){seen[food.cn].g=Math.max(seen[food.cn].g,g);return;}
      seen[food.cn]={food:food,g:g,word:w};
      res.items.push({cn:food.cn,word:w,g:g,food:food,cat:food.cat,src:food.src,
        infer:x.infer||''});
      if(!isSeason(w,food))mainIdx++;
    });
    res.matched=res.items.length;
    // 汇总营养（按每100g × g/100）
    res.items.forEach(function(it){
      var a=it.g/100;
      FIELDS.forEach(function(k){res.sum[k]+=(it.food[k]||0)*a;});
    });
    // 四舍五入展示
    FIELDS.forEach(function(k){
      res.sum[k]=Math.round(res.sum[k]*10)/10;
    });
    calcScore(res);
    return res;
  }

  // 评分与建议：结合菜谱每份估算值 + USDA 食材微量营养素
  function calcScore(res){
    var d=res.dish,s=res.sum;
    var kcal=d.kcal||s.kcal,na=d.na||s.sodium;
    var pk=(d.p||s.p)*4,ck=(d.c||s.c)*4,fk=(d.f||s.f)*9,tot=pk+ck+fk||1;
    var pp=pk/tot*100,cp=ck/tot*100,fp=fk/tot*100;
    var pScore=clamp((d.p||s.p)/25*100,0,100);
    var fScore=clamp(100-Math.abs(fp-25)*2.4,0,100);
    var naScore=clamp(100-Math.max(0,na-600)/2.2,0,100);
    var fiberScore=clamp(s.fiber/6*100,0,100);
    // 微量营养素：按单餐约 1/3 日需计
    var micro=[['k',DRV.k/3],['vitc',DRV.vitc/3],['ca',DRV.ca/3],['fe',DRV.fe/3]];
    var microPct=micro.reduce(function(a,x){return a+clamp(s[x[0]]/x[1]*100,0,100);},0)/micro.length;
    var score=Math.round(pScore*0.22+fScore*0.15+naScore*0.20+fiberScore*0.15+microPct*0.28);
    res.score=clamp(score,0,100);
    res.grade=res.score>=85?'优秀':res.score>=70?'良好':res.score>=55?'一般':'待改善';
    res.pp=Math.round(pp);res.cp=Math.round(cp);res.fp=Math.round(fp);
    var adv=[];
    if(pp<15)adv.push('蛋白质供能偏低，可搭配鸡蛋、鸡胸肉、鱼虾或豆腐提升优质蛋白。');
    else if(pp>35)adv.push('蛋白质供能偏高，建议补充适量复合碳水（糙米、红薯、燕麦）平衡。');
    if(fp>35)adv.push('脂肪供能偏高，注意烹调油与酱料用量，多用蒸煮炖、少油快炒。');
    if(cp<30&&pp<25)adv.push('碳水与蛋白都偏低，作为正餐能量可能不足。');
    if(na>800)adv.push('钠约 '+Math.round(na)+'mg 偏高，生抽/蚝油/豆瓣酱建议减量或选低钠版。');
    if(s.fiber<3)adv.push('膳食纤维偏少，可增加西兰花、菌菇、绿叶菜或杂粮。');
    if(s.vitc<10)adv.push('维C 较少，搭配彩椒、西兰花或餐后水果更均衡。');
    if((d.needs||[]).indexOf('减脂')>=0&&kcal>450)adv.push('减脂目标下这份热量偏高，可减小主食或油用量。');
    if((d.needs||[]).indexOf('增肌')>=0&&(d.p||s.p)<25)adv.push('增肌目标建议蛋白≥25g，可加一份鸡胸/蛋白。');
    if((d.needs||[]).indexOf('低钠')>=0&&na>500)adv.push('低钠需求下这份钠仍偏高，建议减少含钠调味料。');
    if(!adv.length)adv.push('营养结构较均衡，各项指标处于合理区间，继续保持！');
    res.advice=adv;
  }
  function clamp(v,a,b){return Math.max(a,Math.min(b,v));}

  // 每日参考占比
  function drvPct(res,key){
    var v=res.sum[key]||0,t=DRV[key]||1;
    return {v:v,t:t,pct:Math.round(v/t*100)};
  }

  global.RecipeNutrition={
    analyze:analyze,
    drvPct:drvPct,
    findFood:findFood,
    DRV:DRV,
    FIELDS:FIELDS
  };
})(typeof window!=='undefined'?window:globalThis);
