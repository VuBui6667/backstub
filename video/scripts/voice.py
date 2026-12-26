"""Speaks scenes.json with a Microsoft Edge voice: public/vo/<scene>.wav, and when each sentence starts and ends.

Name scenes to speak only those again: voice.py stat link"""
import asyncio, json, os, re, subprocess, sys
import certifi
if os.environ.get('CA_BUNDLE'): certifi.where=lambda: os.environ['CA_BUNDLE']
import edge_tts
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); VOICE=os.environ.get('VOICE','en-US-AndrewMultilingualNeural')
SOUND={}
LINE=asyncio.Semaphore(3) # the service drops calls when there are many at once
os.makedirs(R+'/public/vo',exist_ok=True)
async def speak(s):
    async with LINE: return await take(s)
async def take(s):
    say=' '.join(s['say'])
    for a,b in SOUND.items(): say=say.replace(a,b)
    for n in range(5):
        try:
            words=[]; mp3=f"{R}/public/vo/{s['id']}.mp3"
            with open(mp3,'wb') as f:
                async for c in edge_tts.Communicate(say,VOICE,rate='+6%',boundary='WordBoundary',proxy=os.environ.get('HTTPS_PROXY')).stream():
                    if c['type']=='audio': f.write(c['data'])
                    elif c['type']=='WordBoundary': words.append((c['text'],c['offset']/1e7,(c['offset']+c['duration'])/1e7))
            break
        except Exception as e:
            print(s['id'],type(e).__name__); await asyncio.sleep(2+2*n)
    wav=mp3[:-3]+'wav'; subprocess.run(['ffmpeg','-y','-loglevel','error','-i',mp3,'-af','loudnorm=I=-15:TP=-1.5','-ar','48000','-ac','2',wav],check=True); os.remove(mp3)
    d=float(subprocess.run(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',wav],capture_output=True,text=True).stdout)
    norm=lambda x: re.sub(r'\W','',x).lower(); i=0; cues=[]
    for line in s['say']:
        want=norm(line); got=''; a=i
        while i<len(words) and len(got)<len(want): got+=norm(words[i][0]); i+=1
        if got!=want: print('MISMATCH',s['id'],want,got)
        cues.append({'text':line,'start':round(words[a][1],3),'end':round(words[i-1][2],3),'words':[[w,round(x,2)] for w,x,_ in words[a:i]]})
    return s['id'],{'seconds':round(d,3),'cues':cues}
async def main():
    scenes=json.load(open(R+'/scenes.json')); only=sys.argv[1:]
    old=json.load(open(R+'/src/voice.json')) if only else {}
    new=dict(await asyncio.gather(*(speak(s) for s in scenes if not only or s['id'] in only)))
    out={s['id']:new.get(s['id']) or old[s['id']] for s in scenes}
    json.dump(out,open(R+'/src/voice.json','w'),indent=1)
    for i,v in out.items(): print(i,v['seconds'],[c['start'] for c in v['cues']])
    print(round(sum(v['seconds'] for v in out.values()),1))
asyncio.run(main())
