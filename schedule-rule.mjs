// The preview in the editor and the durable scheduler must use the same local calendar.
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const pad = n=>String(n).padStart(2,"0");
const dateString = d=>d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
function rule(data) {
  const {frequency,time,date,weekday} = data;
  if (!["once","daily","weekdays","weekly"].includes(frequency) ||
      typeof time!=="string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error("请确认重复方式和时间");
  const spec={frequency,time};
  if (frequency==="weekly") {
    if (!Number.isInteger(weekday) || weekday<0 || weekday>6) throw Error("请选择星期");
    spec.weekday=weekday;
  }
  if (frequency==="once") {
    if (typeof date!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error("请选择日期");
    const at=new Date(date+"T"+time+":00");
    if (dateString(at)!==date || pad(at.getHours())+":"+pad(at.getMinutes())!==time)
      throw Error("该日期或本地时间不存在");
    spec.date=date;
  }
  return spec;
}
function nextAt(spec, after) {
  if (spec.frequency==="once") {
    const value=new Date(spec.date+"T"+spec.time+":00").getTime();
    return value>after ? value : null;
  }
  const start=new Date(after);
  const [h,m]=spec.time.split(":").map(Number);
  // Local calendar math avoids 24-hour drift over DST boundaries. Skip a
  // nonexistent local minute. Only the first occurrence of a fold is used.
  for(let delta=0;delta<=14;delta++) {
    const at=new Date(start.getFullYear(),start.getMonth(),start.getDate()+delta,h,m);
    if(at.getHours()!==h || at.getMinutes()!==m || at<=after)continue;
    if(spec.frequency==="weekdays" && [0,6].includes(at.getDay()))continue;
    if(spec.frequency==="weekly" && spec.weekday!==at.getDay())continue;
    return at.getTime();
  }
  throw Error("无法确定下次运行时间");
}
function label(spec) {
  const text={once:spec.date,daily:"每天",weekdays:"周一至周五",weekly:"每周"+"日一二三四五六"[spec.weekday]};
  return text[spec.frequency]+" "+spec.time;
}
export { zone, dateString, rule, nextAt, label };
