import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { dollars, entryLabel, getRecentSourceWeeks, getRecentWeekEntries } from './api';
import type { Entry, RecentSource, RecentSourceSummary } from './api';
import { Button, useTheme } from './ui';

const categories: Record<string,string> = { paycheck:'Paycheck (W-2)', gig:'Self-employment', other:'Other income', vehicle:'Vehicle', work:'Other business expense' };
const groupKey = (group: RecentSource) => JSON.stringify([group.category, group.source]);
const formatDay = (value: string) => new Intl.DateTimeFormat(undefined, { month:'short', day:'numeric', year:'numeric', timeZone:'UTC' }).format(new Date(value + 'T00:00:00Z'));
const countLabel = (count: number) => count + (count === 1 ? ' entry' : ' entries');
const weekEnd = (week: string) => { const value=new Date(week+'T00:00:00Z'); value.setUTCDate(value.getUTCDate()+6); return value.toISOString().slice(0,10); };

type Props = { household:number; kind:'income'|'expense'; asOf:string; revision:unknown; locked:boolean; onRemove:(id:number)=>Promise<void> };
function WeekEntries({ household, kind, asOf, revision, locked, onRemove, group, week }: Props & {group:RecentSource;week:string}) {
  const { styles, color } = useTheme();
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<{ records:Entry[]; next:number|null; busy:boolean; error:boolean }>({records:[],next:null,busy:true,error:false});
  const [confirm, setConfirm] = useState<number>();
  // A dashboard refresh means any earlier pages could be obsolete. Remount
  // details with the newest summary; while loading, no stale removal actions.
  useEffect(() => {
    let active = true;
    setState(old => ({...old,busy:true,error:false}));
    getRecentWeekEntries(household, kind, asOf, group, week, page).then(
      ({records,next_offset}) => { if(active) setState(old=>({records:page ? [...old.records,...records] : records,next:next_offset,busy:false,error:false})); },
      () => { if(active) setState(old=>({...old,busy:false,error:true})); },
    );
    return () => { active=false; };
  },[household,kind,asOf,group,week,page,retry,revision]);
  return <View style={{paddingLeft:12, gap:8, borderLeftWidth:1,borderColor:color.border}}>
    {state.records.map(record => <View key={record.id} style={{flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:8,paddingVertical:5}}>
      <View style={{flexGrow:1,flexBasis:160,gap:2}}>
        <Text style={styles.label}>{entryLabel(record)} · {dollars(record.amount)}</Text>
        <Text style={styles.mute}>{record.person} · {formatDay(record.entry_date)}</Text>
      </View>
      {confirm===record.id ? <View style={styles.row}>
        <Button text="Cancel" variant="line" disabled={locked||state.busy} onPress={()=>setConfirm(undefined)} />
        <Button text="Confirm removal" variant="danger" disabled={locked||state.busy}
          onPress={()=>{setConfirm(undefined);void onRemove(record.id);}} />
      </View> : <Button text="Remove" variant="line" disabled={locked||state.busy} onPress={()=>setConfirm(record.id)} />}
    </View>)}
    {!state.busy&&!state.error&&!state.records.length&&<Text style={styles.mute}>No entries remain in this week.</Text>}
    {state.busy && <ActivityIndicator accessibilityLabel="Loading week entries" color={color.accent}/>}
    {state.error && <><Text accessibilityRole="alert" style={styles.mute}>Could not load entries.</Text><Button text="Retry entries" variant="line" onPress={()=>setRetry(n=>n+1)}/></>}
    {!state.busy&&!state.error&&state.next!=null&&<Button text="Load more entries" variant="line" onPress={()=>setPage(state.next!)}/>}
  </View>;
}

export function WeeklyRecentRecords(props: Props) {
  const { household,kind,asOf,revision }=props;
  const {styles,color}=useTheme();
  const [summary,setSummary]=useState<RecentSourceSummary>();
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  const [selected,setSelected]=useState<string>();
  const [selectedWeek,setSelectedWeek]=useState<string>();
  const [generation,setGeneration]=useState(0);
  useEffect(()=>{
    let active=true;
    setSummary(undefined);setError(false);
    getRecentSourceWeeks(household,kind,asOf).then(value=>{
      if(active){setSummary(value);setGeneration(n=>n+1);}
    },()=>{if(active)setError(true);});
    return ()=>{active=false;};
  },[household,kind,asOf,revision,retry]);
  if(error)return <><Text accessibilityRole="alert" style={styles.mute}>Could not load recent totals.</Text><Button text="Retry recent totals" variant="line" onPress={()=>setRetry(n=>n+1)}/></>;
  if(!summary)return <ActivityIndicator accessibilityLabel="Loading recent totals" color={color.accent}/>;
  return <View style={{gap:10}}>
    <Text style={styles.mute}>{formatDay(summary.start)} – {formatDay(summary.end)} · 13 weeks, including this week. Weeks run Monday–Sunday.</Text>
    {!summary.groups.length&&<Text style={styles.mute}>No entries in this period. Use View History for older records.</Text>}
    {summary.groups.map(group=>{
      const key=groupKey(group),expanded=selected===key;
      return <View key={key} style={{borderWidth:1,borderColor:color.border,borderRadius:12,padding:8,gap:8}}>
        <Pressable accessibilityRole="button" accessibilityState={{expanded}} aria-expanded={expanded} accessibilityLabel={group.label + ', ' + (categories[group.category]||group.category) + ', ' + dollars(group.total) + ', ' + countLabel(group.count)}
          onPress={()=>{setSelected(expanded?undefined:key);setSelectedWeek(undefined);}}
          style={{padding:10,gap:4,backgroundColor:color.tint,borderRadius:8}}>
          <View style={{flexDirection:'row',alignItems:'center',gap:8}}>
            <Text style={[styles.label,{flex:1,flexShrink:1,fontSize:16}]}>{group.label}</Text>
            <Text style={[styles.label,{fontSize:16}]}>{dollars(group.total)} {expanded?'▾':'▸'}</Text>
          </View>
          <Text style={styles.mute}>{categories[group.category]||group.category} · {countLabel(group.count)}</Text>
        </Pressable>
        {expanded&&group.weeks.map((row,index)=>{
          const isOpen=selectedWeek===row.week;
          const range=formatDay(row.week)+' – '+formatDay(weekEnd(row.week));
          const hint=index===0?'This week · ': '';
          return <View key={row.week} style={{gap:6,paddingVertical:5,paddingHorizontal:5,borderTopWidth:1,borderColor:color.border}}>
            <Pressable accessibilityRole={row.count?'button':undefined} accessibilityState={row.count?{expanded:isOpen}:undefined} aria-expanded={row.count?isOpen:undefined}
              accessibilityLabel={hint+range+', '+dollars(row.total)+', '+(row.count?countLabel(row.count):'No entries')}
              disabled={!row.count} onPress={()=>setSelectedWeek(isOpen?undefined:row.week)} style={{flexDirection:'row',alignItems:'center',gap:8,paddingVertical:5}}>
              <View style={{flex:1,gap:2}}>
                <Text style={row.count?styles.label:styles.mute}>{hint}{range}</Text>
                <Text style={styles.mute}>{row.count?countLabel(row.count):'No entries'}</Text>
              </View>
              <Text style={row.count?styles.label:styles.mute}>{dollars(row.total)}{row.count?(isOpen?' ▾':' ▸'):''}</Text>
            </Pressable>
            {isOpen&&row.count>0&&<WeekEntries key={key+row.week+generation} {...props} group={group} week={row.week}/>}
          </View>;
        })}
      </View>;
    })}
  </View>;
}
