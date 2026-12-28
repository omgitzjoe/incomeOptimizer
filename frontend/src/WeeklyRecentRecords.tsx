import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { dollars, entryLabel, getRecentSourceWeeks, getRecentWeekEntries } from './api';
import type { Entry, RecentSource, RecentSourceSummary } from './api';
import { Button, useTheme } from './ui';
import { RecordEditor, recordKey } from './RecordEditor';
import type { RecordChangeHandler, RecordEditorMode } from './RecordEditor';

const categories: Record<string,string> = { paycheck:'Paycheck (W-2)', gig:'Self-employment', other:'Other income', vehicle:'Vehicle', work:'Other business expense' };
const groupKey = (group: RecentSource) => JSON.stringify([group.category, group.source]);
const formatDay = (value: string) => new Intl.DateTimeFormat(undefined, { month:'short', day:'numeric', year:'numeric', timeZone:'UTC' }).format(new Date(value + 'T00:00:00Z'));
const countLabel = (count: number) => count + (count === 1 ? ' entry' : ' entries');
const weekEnd = (week: string) => { const value=new Date(week+'T00:00:00Z'); value.setUTCDate(value.getUTCDate()+6); return value.toISOString().slice(0,10); };

type Props = { household:number; kind:'income'|'expense'; asOf:string; revision:unknown; locked:boolean; onChangeRecord:RecordChangeHandler; onSourceOpen?:()=>void };
function WeekEntries({ household, kind, asOf, revision, locked, onChangeRecord, group, week, summaryRetry, onSaved }: Props & {group:RecentSource;week:string;summaryRetry:number;onSaved:(notice:string)=>void}) {
  const { styles, color } = useTheme();
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<{ records:Entry[]; next:number|null; busy:boolean; error:boolean }>({records:[],next:null,busy:true,error:false});
  const [selection, setSelection] = useState<{ key:string; mode:RecordEditorMode }>();
  const generation = useRef(0);
  const lastLoadedPage = useRef(0);
  // Re-read the loaded page range on a revision change without remounting
  // unchanged record editors or appending a second copy of a stale page.
  const load = async (start: number, through = start) => {
    const id = ++generation.current;
    setState(old => ({...old,busy:true,error:false}));
    try {
      const batch: Entry[] = [];
      let cursor = start, next: number | null;
      do {
        const result = await getRecentWeekEntries(household, kind, asOf, group, week, cursor);
        if (id !== generation.current) return;
        batch.push(...result.records);
        next = result.next_offset;
        if (next === null || next > through) break;
        cursor = next;
      } while (true);
      lastLoadedPage.current = cursor;
      setState(old => ({records:start===0?batch:[...old.records,...batch],next,busy:false,error:false}));
    } catch {
      if (id === generation.current) setState(old => ({...old,busy:false,error:true}));
    }
  };
  useEffect(() => {
    void load(0, lastLoadedPage.current);
    return () => { generation.current++; };
  },[household,kind,asOf,group.category,group.source,week,retry,summaryRetry,revision]);
  return <View style={{paddingLeft:12, gap:8, borderLeftWidth:1,borderColor:color.border}}>
    {state.records.map(record => {
      const key = recordKey(record);
      const mode = selection?.key === key ? selection.mode : undefined;
      return <View key={key} style={{flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:8,paddingVertical:5}}>
        <View style={{flexGrow:1,flexBasis:160,gap:2}}>
          <Text style={styles.label}>{entryLabel(record)} · {dollars(record.amount)}</Text>
          <Text style={styles.mute}>{record.person} · {formatDay(record.entry_date)}</Text>
        </View>
        <RecordEditor household={household} kind={kind} row={record} locked={locked||state.busy||state.error} mode={mode}
          onModeChange={next=>setSelection(next ? {key,mode:next} : undefined)}
          onChangeRecord={onChangeRecord} onSaved={onSaved} />
      </View>;
    })}
    {!state.busy&&!state.error&&!state.records.length&&<Text style={styles.mute}>No entries remain in this week.</Text>}
    {state.busy && <ActivityIndicator accessibilityLabel="Loading week entries" color={color.accent}/>}
    {state.error && <><Text accessibilityRole="alert" style={styles.mute}>Could not load entries.</Text><Button text="Retry entries" variant="line" onPress={()=>setRetry(n=>n+1)}/></>}
    {!state.busy&&!state.error&&state.next!=null&&<Button text="Load more entries" variant="line" disabled={locked} onPress={()=>void load(state.next!)}/>}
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
  const [refreshing,setRefreshing]=useState(true);
  const [notice,setNotice]=useState<string>();
  const saved = (message:string) => {
    setNotice(message);
    // Normally the parent reloaded the dashboard and its revision changes.
    // If refreshing that dashboard failed, still re-read the edited group.
    if (message.includes('Use Refresh')) setRetry(n=>n+1);
  };
  useEffect(()=>{
    let active=true;
    setRefreshing(true);setError(false);
    getRecentSourceWeeks(household,kind,asOf).then(value=>{
      if(active){setSummary(value);setRefreshing(false);}
    },()=>{if(active){setError(true);setRefreshing(false);}});
    return ()=>{active=false;};
  },[household,kind,asOf,revision,retry]);
  if(error&&!summary)return <><Text accessibilityRole="alert" style={styles.mute}>Could not load recent totals.</Text><Button text="Retry recent totals" variant="line" onPress={()=>setRetry(n=>n+1)}/></>;
  if(!summary)return <ActivityIndicator accessibilityLabel="Loading recent totals" color={color.accent}/>;
  const locked = props.locked || refreshing || error;
  // Pin the source being inspected immediately below the record form and
  // recent controls instead of leaving an expanded group buried in the list.
  const groups = selected
    ? [...summary.groups.filter(group=>groupKey(group)===selected),
      ...summary.groups.filter(group=>groupKey(group)!==selected)] : summary.groups;
  return <View style={{gap:10}}>
    {refreshing && <ActivityIndicator accessibilityLabel="Refreshing recent totals" color={color.accent}/>}
    {error && <><Text accessibilityRole="alert" style={styles.mute}>Could not refresh recent totals.</Text><Button text="Retry recent totals" variant="line" onPress={()=>setRetry(n=>n+1)}/></>}
    {notice && <Text style={styles.text} accessibilityRole="alert">{notice}</Text>}
    <Text style={styles.mute}>{formatDay(summary.start)} – {formatDay(summary.end)} · 13 weeks, including this week. Weeks run Monday–Sunday.</Text>
    {!summary.groups.length&&<Text style={styles.mute}>No entries in this period. Use View History for older records.</Text>}
    {groups.map(group=>{
      const key=groupKey(group),expanded=selected===key;
      return <View key={key} style={{borderWidth:1,borderColor:color.border,borderRadius:12,padding:8,gap:8}}>
        <Pressable accessibilityRole="button" accessibilityState={{expanded}} aria-expanded={expanded} accessibilityLabel={group.label + ', ' + (categories[group.category]||group.category) + ', ' + dollars(group.total) + ', ' + countLabel(group.count)}
          disabled={locked} onPress={()=>{setSelected(expanded?undefined:key);setSelectedWeek(undefined);setNotice(undefined);if(!expanded)props.onSourceOpen?.();}}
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
              disabled={!row.count||locked} onPress={()=>{setSelectedWeek(isOpen?undefined:row.week);setNotice(undefined);}} style={{flexDirection:'row',alignItems:'center',gap:8,paddingVertical:5}}>
              <View style={{flex:1,gap:2}}>
                <Text style={row.count?styles.label:styles.mute}>{hint}{range}</Text>
                <Text style={styles.mute}>{row.count?countLabel(row.count):'No entries'}</Text>
              </View>
              <Text style={row.count?styles.label:styles.mute}>{dollars(row.total)}{row.count?(isOpen?' ▾':' ▸'):''}</Text>
            </Pressable>
            {isOpen&&row.count>0&&<WeekEntries key={key+row.week} {...props} locked={locked} group={group} week={row.week} summaryRetry={retry} onSaved={saved}/>}
          </View>;
        })}
      </View>;
    })}
  </View>;
}
