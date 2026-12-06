/* 食Fit · 健康中心逻辑模块（场景模板 / 运动消耗 / 摄入-消耗分析 / 打卡成就 / 购物清单）
 * 纯逻辑，不操作 DOM。依赖运行时的 state（由 index.html 持有）与 DISHES / RecipeNutrition。
 * 所有数据仅存本地 localStorage，不上传。
 */
const Wellness = (function(){
  'use strict';

  /* ============ 场景模板 ============ */
  /* patch 为一键写入档案的参数；切换后由调用方刷新推荐与周计划 */
  const SCENES = [
    {key:'fatloss',  name:'减脂冲刺',   emoji:'🔥', desc:'1600千卡 · 高蛋白低脂',       patch:{goal:'fatloss',  dailyCal:1600, budget:40, maxSpicy:1, taste:'light', activity:1.55}},
    {key:'muscle',   name:'增肌塑形',   emoji:'💪', desc:'2600千卡 · 足蛋白足碳水',     patch:{goal:'muscle',   dailyCal:2600, budget:60, maxSpicy:2, activity:1.725}},
    {key:'lowcarb',  name:'稳糖控糖',   emoji:'🩸', desc:'1800千卡 · 低GI低碳水',       patch:{goal:'lowcarb',  dailyCal:1800, budget:45, maxSpicy:1}},
    {key:'lowsalt',  name:'低钠轻负担', emoji:'🫀', desc:'2000千卡 · 少盐少酱清淡',     patch:{goal:'lowsodium',dailyCal:2000, budget:45, maxSpicy:0, taste:'light'}},
    {key:'budget',   name:'学生党省钱', emoji:'💰', desc:'2000千卡 · 单餐¥25以内',      patch:{goal:'maintain', dailyCal:2000, budget:25, maxSpicy:2}},
    {key:'night',    name:'加班宵夜',   emoji:'🌙', desc:'2100千卡 · 晚间轻负担',       patch:{goal:'maintain', dailyCal:2100, budget:40, maxSpicy:2}},
    {key:'weekend',  name:'周末轻断食', emoji:'🍃', desc:'1400千卡 · 蛋奶素清淡',       patch:{goal:'fatloss',  dailyCal:1400, diet:'ova', budget:35, maxSpicy:0, taste:'light'}},
    {key:'training', name:'运动训练日', emoji:'🏃', desc:'2600千卡 · 高能量补给',       patch:{goal:'muscle',   dailyCal:2600, budget:55, maxSpicy:2, activity:1.725}}
  ];

  /* ============ 运动 MET 表（MET = 代谢当量，中等强度取值） ============ */
  const EXERCISES = [
    {key:'walk',    name:'快走',   emoji:'🚶', met:4.3},
    {key:'jog',     name:'慢跑',   emoji:'🏃', met:7.0},
    {key:'run',     name:'跑步',   emoji:'💨', met:9.8},
    {key:'bike',    name:'骑行',   emoji:'🚴', met:6.8},
    {key:'swim',    name:'游泳',   emoji:'🏊', met:7.0},
    {key:'rope',    name:'跳绳',   emoji:'🪢', met:11.8},
    {key:'yoga',    name:'瑜伽',   emoji:'🧘', met:3.0},
    {key:'strength',name:'力量训练',emoji:'🏋️', met:5.0},
    {key:'hiit',    name:'HIIT',  emoji:'🔥', met:8.8},
    {key:'stairs',  name:'爬楼梯', emoji:'🪜', met:8.8},
    {key:'ball',    name:'球类',   emoji:'🏀', met:7.0},
    {key:'dance',   name:'跳舞',   emoji:'💃', met:6.5},
    {key:'house',   name:'家务',   emoji:'🧹', met:3.3}
  ];
  const ACTIVITIES = [
    {v:1.2,   n:'久坐少动', d:'几乎不运动'},
    {v:1.375, n:'轻度活动', d:'每周1-3次'},
    {v:1.55,  n:'中度活动', d:'每周3-5次'},
    {v:1.725, n:'高强度',   d:'每周6-7次'}
  ];

  /* ============ 日期工具 ============ */
  function keyOf(d){
    return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  }
  function todayKey(){ return keyOf(new Date()); }
  function parseKey(k){
    const a=String(k||'').split('-').map(Number);
    return new Date(a[0]||1970, (a[1]||1)-1, a[2]||1);
  }
  function shiftKey(k,delta){
    const d=parseKey(k); d.setDate(d.getDate()+delta); return keyOf(d);
  }
  function mondayOf(k){
    const d=parseKey(k), day=(d.getDay()+6)%7;
    d.setDate(d.getDate()-day); return keyOf(d);
  }
  function monthOf(k){ return String(k||'').slice(0,7); }
  function yearOf(k){ return String(k||'').slice(0,4); }
  function daysInMonth(y,m){ return new Date(y,m,0).getDate(); }

  /* ============ 基础代谢 / 每日总消耗 / 运动消耗 ============ */
  /* Mifflin-St Jeor 公式：较 OMNI 更贴近国人日常估算，仅用于趋势参考 */
  function bmr(st){
    const w=+st.weight||60, h=+st.height||170, a=+st.age||28;
    return Math.round(10*w + 6.25*h - 5*a + (st.sex==='male'?5:-161));
  }
  function activityOf(st){
    const v=+st.activity;
    return (v>=1.2&&v<=2)?v:1.375;
  }
  /* 基础总消耗（不含当次运动）：BMR × 活动系数 */
  function tdee(st){ return Math.round(bmr(st)*activityOf(st)); }
  function metOf(key){
    const e=EXERCISES.find(x=>x.key===key);
    return e?e.met:0;
  }
  function nameOfExercise(key){
    const e=EXERCISES.find(x=>x.key===key);
    return e?e.name:'运动';
  }
  /* 运动额外消耗 = MET × 体重(kg) × 时长(h) */
  function burn(st,type,minutes){
    const met=metOf(type), min=Math.max(0,+minutes||0);
    if(!met||!min)return 0;
    return Math.round(met*(+st.weight||60)*min/60);
  }

  /* ============ 单日收支 ============ */
  function dayStats(st,k){
    const il=(st.intake&&st.intake[k])||[];
    const el=(st.exercise&&st.exercise[k])||[];
    const intake=Math.round(il.reduce((a,x)=>a+(+x.kcal||0),0));
    const exercise=Math.round(el.reduce((a,x)=>a+(+x.kcal||0),0));
    const basal=tdee(st);
    const burnTotal=basal+exercise;
    return {
      key:k, intake:intake, exercise:exercise, basal:basal, burn:burnTotal,
      net:intake-burnTotal, meals:il.length, workouts:el.length
    };
  }
  function allDateKeys(st){
    const set={};
    Object.keys(st.intake||{}).forEach(k=>set[k]=1);
    Object.keys(st.exercise||{}).forEach(k=>set[k]=1);
    Object.keys(st.checkin||{}).forEach(k=>set[k]=1);
    return Object.keys(set).filter(k=>/^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
  }
  function hasRecord(st,k){
    return ((st.intake&&st.intake[k]||[]).length>0)
        || ((st.exercise&&st.exercise[k]||[]).length>0)
        || !!(st.checkin&&st.checkin[k]);
  }

  /* ============ 按日 / 月 / 年聚合 ============ */
  /* dim: 'day' | 'month' | 'year'；返回时间桶，每桶只统计"有记录"的日子 */
  function series(st,dim,n){
    dim=dim||'day';
    n=+n|| (dim==='day'?30:(dim==='month'?12:5));
    const now=new Date(), buckets=[];
    const keys=allDateKeys(st);

    if(dim==='day'){
      for(let i=n-1;i>=0;i--){
        const d=new Date(now); d.setDate(d.getDate()-i);
        const k=keyOf(d);
        buckets.push({key:k,short:(d.getMonth()+1)+'/'+d.getDate(),full:k,start:k,end:k});
      }
    }else if(dim==='month'){
      for(let i=n-1;i>=0;i--){
        const d=new Date(now.getFullYear(),now.getMonth()-i,1);
        const y=d.getFullYear(), m=d.getMonth()+1;
        const k=y+'-'+String(m).padStart(2,'0');
        buckets.push({key:k,short:m+'月',full:y+'年'+m+'月',start:k+'-01',end:k+'-'+String(daysInMonth(y,m)).padStart(2,'0')});
      }
    }else{
      const ys={}; keys.forEach(k=>ys[yearOf(k)]=1); ys[String(now.getFullYear())]=1;
      const list=Object.keys(ys).filter(y=>/^\d{4}$/.test(y)).sort().slice(-n);
      list.forEach(y=>buckets.push({key:y,short:y.slice(2)+'年',full:y+'年',start:y+'-01-01',end:y+'-12-31'}));
    }

    return buckets.map(b=>{
      let intake=0,exercise=0,meals=0,workouts=0,days=0;
      keys.forEach(k=>{
        if(k<b.start||k>b.end)return;
        if(!hasRecord(st,k))return;
        const s=dayStats(st,k);
        intake+=s.intake; exercise+=s.exercise; meals+=s.meals; workouts+=s.workouts; days++;
      });
      const basal=tdee(st)*days, burn=basal+exercise;
      return {
        key:b.key, short:b.short, full:b.full, start:b.start, end:b.end,
        intake:Math.round(intake), exercise:Math.round(exercise), basal:Math.round(basal),
        burn:Math.round(burn), net:Math.round(intake-burn), meals:meals, workouts:workouts, days:days
      };
    });
  }

  /* 分析结论：基于已聚合的时间桶 */
  function summary(rows){
    const valid=(rows||[]).filter(r=>r.days>0);
    if(!valid.length)return {hasData:false,text:'所选区间还没有记录。去「记一餐」或「运动录入」后，这里会出现摄入与消耗的对比分析。'};
    const sum=(f)=>valid.reduce((a,r)=>a+f(r),0);
    const days=sum(r=>r.days), intake=sum(r=>r.intake), burn=sum(r=>r.burn);
    const avgIn=Math.round(intake/days), avgBurn=Math.round(burn/days), net=avgIn-avgBurn;
    const surplus=valid.filter(r=>r.net>0).length, deficit=valid.filter(r=>r.net<0).length;
    const tips=[];
    if(net>300)tips.push('平均每日热量盈余约 '+Math.abs(net)+' 千卡，若目标是减脂，建议减少高油高糖或增加运动量。');
    else if(net<-500)tips.push('平均每日热量缺口约 '+Math.abs(net)+' 千卡，缺口偏大，注意保证蛋白质与基础营养，避免过度节食。');
    else tips.push('平均热量收支接近平衡（差 '+Math.abs(net)+' 千卡/天），有利于维持体重与营养状态。');
    if(surplus&&deficit)tips.push('区间内有 '+surplus+' 个盈余单位、'+deficit+' 个缺口单位，波动较大，尽量保持规律。');
    if(valid.filter(r=>!r.workouts).length>valid.length*0.6)tips.push('多数单位没有运动记录，可试试「运动录入」，让消耗侧更完整。');
    tips.push('说明：消耗=基础代谢×活动系数+运动额外消耗，按当前身体数据估算，仅供趋势参考，非医疗建议。');
    return {
      hasData:true, days:days, avgIn:avgIn, avgBurn:avgBurn, net:net,
      surplus:surplus, deficit:deficit, text:tips.join('<br>')
    };
  }

  /* ============ 连续打卡与成就 ============ */
  function streak(st){
    let k=todayKey(), n=0;
    if(!hasRecord(st,k))k=shiftKey(k,-1); // 今天还没记录不算断签
    const guard=3660;
    while(hasRecord(st,k)&&n<guard){n++;k=shiftKey(k,-1);}
    return n;
  }
  function totalStats(st){
    let meals=0,workouts=0,activeDays=0,burnTotal=0;
    Object.keys(st.intake||{}).forEach(k=>meals+=(st.intake[k]||[]).length);
    Object.keys(st.exercise||{}).forEach(k=>{
      const l=st.exercise[k]||[]; workouts+=l.length;
      burnTotal+=l.reduce((a,x)=>a+(+x.kcal||0),0);
    });
    activeDays=allDateKeys(st).filter(k=>hasRecord(st,k)).length;
    return {meals:meals,workouts:workouts,activeDays:activeDays,burnTotal:Math.round(burnTotal),streak:streak(st)};
  }
  const BADGES=[
    {key:'first',   name:'初露锋芒', emoji:'🌱', desc:'完成第一次饮食记录',        test:(s,t)=>t.meals>=1,              prog:(s,t)=>Math.min(1,t.meals/1)},
    {key:'streak3', name:'三日成习', emoji:'🔥', desc:'连续记录 3 天',             test:(s,t)=>t.streak>=3,             prog:(s,t)=>Math.min(1,t.streak/3)},
    {key:'streak7', name:'一周坚持', emoji:'📅', desc:'连续记录 7 天',             test:(s,t)=>t.streak>=7,             prog:(s,t)=>Math.min(1,t.streak/7)},
    {key:'streak15',name:'半月不辍', emoji:'🏅', desc:'连续记录 15 天',            test:(s,t)=>t.streak>=15,            prog:(s,t)=>Math.min(1,t.streak/15)},
    {key:'streak30',name:'月度达人', emoji:'👑', desc:'连续记录 30 天',            test:(s,t)=>t.streak>=30,            prog:(s,t)=>Math.min(1,t.streak/30)},
    {key:'meals30', name:'记录有方', emoji:'📖', desc:'累计记录 30 餐',            test:(s,t)=>t.meals>=30,             prog:(s,t)=>Math.min(1,t.meals/30)},
    {key:'sport1',  name:'动起来了', emoji:'🏃', desc:'完成第一次运动记录',        test:(s,t)=>t.workouts>=1,           prog:(s,t)=>Math.min(1,t.workouts/1)},
    {key:'sport10', name:'运动达人', emoji:'💪', desc:'累计 10 次运动',            test:(s,t)=>t.workouts>=10,          prog:(s,t)=>Math.min(1,t.workouts/10)},
    {key:'burn3k',  name:'消耗高手', emoji:'⚡', desc:'累计运动消耗 3000 千卡',     test:(s,t)=>t.burnTotal>=3000,       prog:(s,t)=>Math.min(1,t.burnTotal/3000)},
    {key:'days30',  name:'持之以恒', emoji:'💎', desc:'累计 30 天有记录',          test:(s,t)=>t.activeDays>=30,        prog:(s,t)=>Math.min(1,t.activeDays/30)}
  ];
  function badges(st){
    const t=totalStats(st);
    return BADGES.map(b=>({
      key:b.key,name:b.name,emoji:b.emoji,desc:b.desc,
      earned:!!b.test(st,t),progress:Math.round(b.prog(st,t)*100)
    }));
  }

  /* ============ 周计划 ↔ 摄入 联动 ============ */
  function weekPlanProgress(st){
    const p=st.weekPlan;
    if(!p||!p.days||p.days.length!==7)return {done:0,total:0,days:[],weekKey:''};
    const base=p.weekKey||mondayOf(todayKey());
    let done=0,total=0;
    const days=p.days.map((day,i)=>{
      const dateKey=shiftKey(base,i);
      const eaten=(st.intake&&st.intake[dateKey])||[];
      const ids={}; eaten.forEach(x=>ids[x.id]=1);
      const meals=['lunch','dinner'].map(m=>{
        const it=day&&day[m];
        const ok=!!(it&&ids[it.id]);
        total++;
        if(ok)done++;
        return {meal:m,item:it,done:ok,dateKey:dateKey};
      });
      return {idx:i,dateKey:dateKey,meals:meals,done:meals.filter(x=>x.done).length};
    });
    return {done:done,total:total,days:days,weekKey:base};
  }

  /* ============ 购物清单（来自周计划里的自炊菜食材） ============ */
  function shopping(st){
    const p=st.weekPlan, counts={};
    if(!p||!p.days)return [];
    p.days.forEach(day=>{
      ['lunch','dinner'].forEach(m=>{
        const it=day&&day[m];
        if(!it||it.src!=='cook')return;
        const d=(typeof DISHES!=='undefined')&&DISHES.find(x=>x.id===it.id);
        if(!d||!d.ingr)return;
        String(d.ingr).split(/[、,，\/\s]+/).filter(Boolean).forEach(raw=>{
          let cn=raw,cat='其他';
          if(typeof RecipeNutrition!=='undefined'&&RecipeNutrition.findFood){
            const f=RecipeNutrition.findFood(raw);
            if(f){cn=f.cn;cat=f.cat;}
          }
          if(!counts[cn])counts[cn]={cn:cn,cat:cat,count:0,from:[]};
          counts[cn].count++;
          if(counts[cn].from.indexOf(d.name)<0)counts[cn].from.push(d.name);
        });
      });
    });
    const order={'谷薯':1,'肉禽':2,'水产蛋':3,'奶豆':4,'蔬菜':5,'水果':6,'坚果种子':7,'油脂调味':8,'其他':9};
    return Object.keys(counts).map(k=>counts[k]).sort((a,b)=>
      (order[a.cat]||9)-(order[b.cat]||9) || b.count-a.count || a.cn.localeCompare(b.cn,'zh')
    );
  }
  function shoppingText(st,list){
    const rows=list||shopping(st);
    const byCat={};
    rows.forEach(r=>{(byCat[r.cat]=byCat[r.cat]||[]).push(r.cn+' ×'+r.count);});
    return Object.keys(byCat).map(c=>'【'+c+'】\n'+byCat[c].join('\n')).join('\n\n');
  }

  /* ============ 对外接口 ============ */
  return {
    SCENES:SCENES, EXERCISES:EXERCISES, ACTIVITIES:ACTIVITIES, BADGES:BADGES,
    keyOf:keyOf, todayKey:todayKey, shiftKey:shiftKey, mondayOf:mondayOf,
    bmr:bmr, tdee:tdee, activityOf:activityOf, metOf:metOf, nameOfExercise:nameOfExercise, burn:burn,
    dayStats:dayStats, series:series, summary:summary,
    streak:streak, totalStats:totalStats, badges:badges,
    weekPlanProgress:weekPlanProgress, shopping:shopping, shoppingText:shoppingText
  };
})();
