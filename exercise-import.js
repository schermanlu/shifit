/* 食Fit · 运动数据导入解析引擎
 * 把来自其他 App / 手机系统的运动文本或文件，解析成标准化运动记录。
 * 纯逻辑，不操作 DOM。依赖运行时的 Wellness（用于 MET 与消耗换算）。
 * 支持：步数 / 时长 / 距离 / 热量 / 运动类型关键词，兼容微信运动、Keep、华为运动健康、Apple 健康、咕咚等常见文案。
 */
const ExerciseImport = (function(){
  'use strict';

  /* 运动类型关键词 → Wellness.EXERCISES 的 key，按特异性从长到短匹配 */
  const TYPE_RULES = [
    {key:'rope',     words:['跳绳','绳索','jump rope']},
    {key:'hiit',     words:['hiit','高强度间歇','间歇训练',' Tabata']},
    {key:'stairs',   words:['爬楼梯','爬楼','登山','爬坡','台阶']},
    {key:'strength', words:['力量训练','力量','撸铁','器械','健身','无氧','举重','深蹲']},
    {key:'swim',     words:['游泳','自由泳','蛙泳','仰泳','蝶泳']},
    {key:'bike',     words:['骑行','骑车','自行车','动感单车','单车','cycling']},
    {key:'dance',    words:['跳舞','舞蹈','广场舞','爵士','街舞']},
    {key:'ball',     words:['篮球','足球','羽毛球','乒乓球','网球','排球','高尔夫','球类']},
    {key:'yoga',     words:['瑜伽','普拉提','拉伸','yoga']},
    {key:'house',    words:['家务','打扫','拖地','扫地','整理房间']},
    {key:'run',      words:['跑步','户外跑','晨跑','夜跑','快跑','长跑','跑步行','越野跑','running']},
    {key:'jog',      words:['慢跑','小跑',' jogging','轻松跑']},
    {key:'walk',     words:['快走','步行','走路','散步','徒步','健走','走步','walking']}
  ];
  /* 距离估算默认速度 km/h：无时长时由距离反推 */
  const SPEED = {walk:5, jog:8, run:10, bike:16, swim:3, stairs:6, rope:10, dance:6, ball:8, yoga:0, strength:0, hiit:0, house:3};
  /* 步频：步/分钟（用于步数反推时长） */
  const CADENCE = 110;

  const CN_NUM = {'零':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10,'半':0.5};
  function cnNumber(s){
    if(!s)return null;
    if(/^\d+(\.\d+)?$/.test(s))return parseFloat(s);
    if(s==='十')return 10;
    let m=s.match(/^十([一二三四五六七八九])$/);if(m)return 10+CN_NUM[m[1]];
    m=s.match(/^([二三四五六七八九])十([一二三四五六七八九])?$/);if(m)return CN_NUM[m[1]]*10+(m[2]?CN_NUM[m[2]]:0);
    if(CN_NUM[s]!=null)return CN_NUM[s];
    return null;
  }

  /* 识别运动类型：返回 key 或 null */
  function detectType(text){
    const t=String(text||'').toLowerCase();
    for(const r of TYPE_RULES){
      for(const w of r.words){
        if(t.indexOf(w.toLowerCase())>=0)return r.key;
      }
    }
    return null;
  }

  /* 提取时长（分钟）。支持「30分钟」「1小时30分」「1.5h」「45min」 */
  function extractMinutes(text){
    const t=String(text||'');
    let m=t.match(/(\d+(?:\.\d+)?)\s*(?:小时|个小时|hr|h)(?:\s*(\d+(?:\.\d+)?)\s*(?:分钟|分|min))?/i);
    if(m){const h=parseFloat(m[1]),mi=m[2]?parseFloat(m[2]):0;return Math.round(h*60+mi);}
    m=t.match(/(\d+(?:\.\d+)?)\s*(?:分钟|分|min|mins)/i);
    if(m)return Math.round(parseFloat(m[1]));
    // 纯中文数字时长「三十分钟」
    m=t.match(/([一二三四五六七八九十]+)\s*(?:分钟|分)/);
    if(m){const n=cnNumber(m[1]);if(n!=null)return Math.round(n);}
    return null;
  }

  /* 提取距离（公里） */
  function extractKm(text){
    const t=String(text||'');
    let m=t.match(/(\d+(?:\.\d+)?)\s*(?:公里|千米|km|公里数)/i);
    if(m)return parseFloat(m[1]);
    m=t.match(/(\d+(?:\.\d+)?)\s*(?:米|m)(?!\w)/i);
    if(m){const v=parseFloat(m[1]);return v>1000?v/1000:null;}
    return null;
  }

  /* 提取步数：优先「步数 12345」「12345 步」，避免把日期里的数字误判为步数 */
  function extractSteps(text){
    let t=String(text||'');
    // 先把日期（含 YYYY-MM-DD / YYYY年M月D日）抹掉，防止「11-29 步行8000步」匹配成 29 步
    t=t.replace(/20\d{2}[-/年]\d{1,2}[-/月]\d{1,2}日?/g,' ');
    let m=t.match(/(?:步数|微信运动|今日步数|走路步数)[^\d]{0,6}(\d{2,7})/);
    if(m)return parseInt(m[1],10);
    m=t.match(/(^|[^\d\-/])(\d{2,7})\s*步/);
    if(m)return parseInt(m[2],10);
    // 中文数字步数「一万步」「8000步行」也覆盖
    m=t.match(/([一二三四五六七八九十]+)万?步/);
    if(m){const n=cnNumber(m[1]);if(n!=null)return Math.round(n*(t.indexOf('万步')>=0?10000:1));}
    return null;
  }

  /* 提取热量（千卡） */
  function extractKcal(text){
    const t=String(text||'');
    let m=t.match(/(\d+(?:\.\d+)?)\s*(?:千卡|大卡|kcal|卡路里|卡)(?!\w)/i);
    if(m)return Math.round(parseFloat(m[1]));
    return null;
  }
  /* 纯数字热量（CSV/JSON 的独立列），无单位 */
  function plainKcal(v){
    if(v==null||v==='')return null;
    const n=parseFloat(String(v).replace(/[^\d.]/g,''));
    return isFinite(n)&&n>0?Math.round(n):null;
  }

  /* 提取日期偏移：今天=0，昨天=-1，或 YYYY-MM-DD / MM-DD */
  function extractDate(text){
    const t=String(text||'');
    if(/昨天|昨日/.test(t))return -1;
    if(/前天/.test(t))return -2;
    if(/今天|今日/.test(t))return 0;
    let m=t.match(/(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})/);
    if(m){
      const y=+m[1],mo=+m[2],d=+m[3];
      const dt=new Date(y,mo-1,d),now=new Date();
      const a=new Date(dt.getFullYear(),dt.getMonth(),dt.getDate()),b=new Date(now.getFullYear(),now.getMonth(),now.getDate());
      return Math.round((b-a)/86400000)*-1;
    }
    return 0;
  }

  /* 由一条文本解析出标准化运动记录；无法识别运动则返回 null */
  function parseLine(text,st){
    st=st||{};
    const raw=String(text||'').trim();
    if(!raw)return null;
    const type=detectType(raw);
    const steps=extractSteps(raw);
    if(!type && !steps)return null; // 既没有运动类型也没有步数，跳过

    const dayOffset=extractDate(raw);
    let min=extractMinutes(raw);
    const km=extractKm(raw);
    let kcal=extractKcal(raw);
    let src='文本';

    // 跳绳次数反推时长（约 120 次/分钟）
    let ropeCount=null;
    if(type==='rope'){
      const rm=raw.match(/(\d{2,5})\s*个/);
      if(rm)ropeCount=parseInt(rm[1],10);
    }
    // 步数反推时长/消耗
    if(steps && !min){min=Math.round(steps/CADENCE);}
    if(ropeCount && !min){min=Math.max(1,Math.round(ropeCount/120));}
    if(km && !min){const sp=SPEED[type||'walk']||5;if(sp)min=Math.round(km/sp*60);}
    if(!min)min=null;

    // 热量：优先文本给出的，否则用 MET 估算（步数场景按 walk）
    const useType=type||'walk';
    const met=(typeof Wellness!=='undefined'&&Wellness.metOf)?Wellness.metOf(useType):5;
    const kcalEstimated=(kcal==null);
    if(kcal==null && min) kcal=Math.round(met*(st.weight||60)*min/60);

    return {
      type:useType,
      min:min||0,
      kcal:kcal||0,
      steps:steps||0,
      km:km||0,
      dayOffset:dayOffset,
      source:src,
      raw:raw,
      ropeCount:ropeCount||0,
      estimatedKcal:kcalEstimated // 标记热量是否为估算
    };
  }

  /* 解析多行文本：按换行/分号/句号切分，去重后返回记录数组 */
  function parseText(text,st){
    const lines=String(text||'').split(/[\n\r;；。]+/).map(x=>x.trim()).filter(Boolean);
    const out=[],seen={};
    lines.forEach(l=>{
      const r=parseLine(l,st);
      if(!r)return;
      const key=r.type+'|'+r.min+'|'+r.steps+'|'+r.dayOffset;
      if(seen[key])return;
      seen[key]=1;out.push(r);
    });
    return out;
  }

  /* 解析 CSV：每行「日期,运动类型,时长分钟,消耗千卡」或「日期,描述」 */
  function parseCSV(text,st){
    st=st||{};
    const lines=String(text||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    const out=[];
    lines.forEach((line,i)=>{
      const cols=line.split(/[,\t]/).map(x=>x.trim().replace(/^"|"$/g,''));
      if(!cols.length)return;
      // 表头跳过
      if(i===0 && /日期|date|运动|type|时长|duration/i.test(cols.join(' ')))return;
      const dateStr=cols[0]||'';
      const type=detectType(cols.join(' '))||'walk';
      let min=extractMinutes(cols[2]||'')||extractMinutes(cols[1]||'');
      let kcal=extractKcal(cols[3]||'')||plainKcal(cols[3]);
      const steps=extractSteps(cols.join(' '))||0;
      const km=extractKm(cols.join(' '))||0;
      if(km&&!min){const sp=SPEED[type]||5;if(sp)min=Math.round(km/sp*60);}
      const met=(typeof Wellness!=='undefined'&&Wellness.metOf)?Wellness.metOf(type):5;
      if(!min&&steps)min=Math.round(steps/CADENCE);
      if(kcal==null&&min)kcal=Math.round(met*(st.weight||60)*min/60);
      if(!min&&!kcal&&!steps)return;
      // 解析日期字符串到偏移
      let dayOffset=0;
      let m=dateStr.match(/(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})/);
      if(m){
        const dt=new Date(+m[1],+m[2]-1,+m[3]),now=new Date();
        dayOffset=Math.round((new Date(now.getFullYear(),now.getMonth(),now.getDate())-dt)/86400000)*-1;
      }
      out.push({type:type,min:min||0,kcal:kcal||0,steps:steps,km:km,dayOffset:dayOffset,source:'CSV',raw:line,estimatedKcal:false});
    });
    return out;
  }

  /* 解析 JSON：支持数组或 {records:[...]}，字段兼容常见命名 */
  function parseJSON(text,st){
    st=st||{};
    let obj;
    try{obj=JSON.parse(String(text));}catch(e){return [];}
    const arr=Array.isArray(obj)?obj:(obj.records||obj.data||obj.activities||[]);
    if(!Array.isArray(arr))return [];
    const out=[];
    arr.forEach(item=>{
      if(!item||typeof item!=='object')return;
      const desc=[item.name,item.type,item.activity,item.activityName,item.sport,item.desc].filter(Boolean).join(' ');
      const type=detectType(desc)||detectType(JSON.stringify(item))||'walk';
      let min=+(item.minutes||item.duration||item.min||item.time||0);
      if(min>1000)min=Math.round(min/60000); // 毫秒
      if(!min)min=extractMinutes(desc)||0;
      let kcal=plainKcal(item.kcal||item.calories||item.energy)||extractKcal(desc);
      const steps=+(item.steps||item.stepCount||0);
      const met=(typeof Wellness!=='undefined'&&Wellness.metOf)?Wellness.metOf(type):5;
      if(!min&&steps)min=Math.round(steps/CADENCE);
      if(kcal==null&&min)kcal=Math.round(met*(st.weight||60)*min/60);
      if(!min&&!kcal&&!steps)return;
      let dayOffset=0;
      const ds=item.date||item.day||item.time||'';
      let m=String(ds).match(/(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})/);
      if(m){
        const dt=new Date(+m[1],+m[2]-1,+m[3]),now=new Date();
        dayOffset=Math.round((new Date(now.getFullYear(),now.getMonth(),now.getDate())-dt)/86400000)*-1;
      }
      out.push({type:type,min:min,kcal:kcal||0,steps:steps,km:+(item.km||item.distance||0)||0,
        dayOffset:dayOffset,source:'文件',raw:desc||JSON.stringify(item).slice(0,60),estimatedKcal:false});
    });
    return out;
  }

  /* 自动判断格式并解析 */
  function parseAny(text,st){
    const t=String(text||'').trim();
    if(!t)return [];
    if(t.charAt(0)==='['||t.charAt(0)==='{'){
      const j=parseJSON(t,st);
      if(j.length)return j;
    }
    if(/[,，\t]/.test(t.split('\n')[0])){
      const c=parseCSV(t,st);
      if(c.length)return c;
    }
    return parseText(t,st);
  }

  /* 把解析结果转换为 state.exercise 可写入的记录（含日期 key） */
  function toExerciseRecords(records,todayKey,shiftKey){
    return records.map(r=>{
      const dk=shiftKey(todayKey,r.dayOffset||0);
      return {dateKey:dk,type:r.type,min:r.min,kcal:r.kcal,steps:r.steps,km:r.km,source:r.source,raw:r.raw};
    });
  }

  return {
    TYPE_RULES:TYPE_RULES, detectType:detectType,
    extractMinutes:extractMinutes, extractKm:extractKm, extractSteps:extractSteps, extractKcal:extractKcal,
    parseLine:parseLine, parseText:parseText, parseCSV:parseCSV, parseJSON:parseJSON, parseAny:parseAny,
    toExerciseRecords:toExerciseRecords
  };
})();
