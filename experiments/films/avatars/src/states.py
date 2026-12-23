from film import *
hold=dict(idle=1.5,thinking=2.35,working=2.7,question=1.9,waiting=2.3,paused=1.5,error=1.7,done=1.7)
o=['idle','thinking','working','question','waiting','paused','error','done']
t=0; go=[]; S=[]
for a in ('handoff','investigator'):
    for s in o: q=round(t*24)/24; go.append([q,f'{a}/{s}']); S.append((q,a,s)); t+=hold[s]*(1.18 if s=='working' and a=='investigator' else 1)
go.append([round(t*24)/24,'handoff/idle']); S.append((round(t*24)/24,'handoff','idle')); END=t+1.3; MID=S[8][0]
T=[dict(a='all',first='handoff/idle',go=go[1:],t0=0,t1=END)]; R=tracks(T,'st')
TH=dump([dict(a=a,s=s,t=0.0) for a in ('handoff','investigator') for s in o],'th')
def draw(c,t):
    mark(c,fr(R[0],T[0],t),36,270,1008,LIGHT)
    A=[(-1,'Handoff',MID+.12),(MID+.12,'Investigator',S[16][0]+.12),(S[16][0]+.12,'Handoff',None)]
    for a,n,b in A: label(c,n,t-a,90,190,56,500,LIGHT['m'],None if b is None else b-a-.14)
    for k,(q,a,s) in enumerate(S): label(c,WORDS[s],t-(q+.12 if k else -1),84,1510,150,600,LIGHT['k'],(S[k+1][0]-q-.02+(0 if k else q+1.12)) if k+1<len(S) else None)
    k=max(i for i,x in enumerate(S) if x[0]<=t); base=8 if S[k][1]=='investigator' else 0
    for i in range(8):
        x=76+i*118; on=k%8==i and k<16 or (k==16 and i==0); u=.24
        if on: u=.24+.76*ez((t-S[k][0])/.25)
        pal={**LIGHT,'k':mixc(LIGHT['bg'],LIGHT['k'],u),'o':mixc(LIGHT['bg'],LIGHT['o'],u)}; mark(c,TH[base+i],x,1660,104,pal)
if __name__=='__main__':
    print('END',END); cues=[q for q in R[0]['cues'] if q['t']<END-.05]
    if len(sys.argv)>1: strip(draw,[i*END/36 for i in range(36)],12,'work/st_strip.png',165)
    else: render(draw,END,'states',cues)
