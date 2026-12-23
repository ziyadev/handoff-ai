from film import *
P=dict(handoff=[('idle',1.15),('working',1.9),('question',1.15),('done',.95)],investigator=[('idle',1.0),('working',1.9),('waiting',1.75),('done',.95)],
 fixer=[('idle',.95),('thinking',1.5),('working',1.6),('done',.95)],reviewer=[('idle',.95),('working',1.95),('waiting',1.2),('done',.95)],
 security=[('idle',.95),('thinking',1.45),('working',1.75),('done',.95)],release=[('idle',.95),('waiting',1.15),('working',1.7),('done',.95)],
 qa=[('idle',.95),('working',1.85),('thinking',1.35),('error',1.05)],tests=[('idle',.95),('working',1.7),('waiting',1.25),('done',.95)])
t=0.; go=[]; names=[]; states=[]
for a in AG:
    names.append((t+.12,NM[AG.index(a)]))
    for s,d in P[a]: go.append([round(t*24)/24,f'{a}/{s}']); states.append((round(t*24)/24+.12,WORDS[s])); t+=d
names[0]=(-1,'Handoff'); states[0]=(-1,'Ready')
G=round(t*24)/24                       # everyone arrives
beat=[('idle',0),('working',1.5),('thinking',3.6),('question',5.2),('waiting',6.6),('paused',8.3),('error',9.4),('working',10.6),('done',12.3),('idle',14.0)]
D0=G+7.1; D1=G+10.75; END=G+16.2      # dark between D0 and D1... stays dark to the end
solo=dict(a='all',first='handoff/idle',go=go[1:],t0=0,t1=G)
T=[solo]
for i,a in enumerate(AG):
    lag=lambda k:round((((i%2)+(i//2))*.085+(0 if k else .12+.09*i))*24)/24
    g=[[round((G+b)*24)/24+lag(k),s] for k,(s,b) in enumerate(beat)]
    if a=='tests': g=g[1:]
    T.append(dict(a=a,first='done' if a=='tests' else 'blank',go=g,t0=0,t1=END,x=.3 if i%2==0 else .7))
R=tracks(T,'show')
cell=lambda i:(110+(i%2)*464,70+(i//2)*452,396)
def world(c,t,pal):
    c.drawColor(col(pal['bg']))
    if t<G:
        mark(c,fr(R[0],T[0],t),36,300,1008,pal)
        for k,(a,n) in enumerate(names): label(c,n,t-a,84,1560,136,600,pal['k'],(names[k+1][0] if k+1<len(names) else G)-a-.14)
        for k,(a,n) in enumerate(states): label(c,n,t-a,90,1660,54,500,pal['m'],(states[k+1][0] if k+1<len(states) else G)-a-.14)
        return
    for i,a in enumerate(AG):
        x,y,s=cell(i)
        if a=='tests': u=io((t-G)/.6); x,y,s=36+(x-36)*u,300+(y-300)*u,1008+(s-1008)*u
        L=fr(R[i+1],T[i+1],t)
        mark(c,L,x,y,s,pal)
        label(c,NM[i],t-G-.35-.09*i,cell(i)[0]+28,cell(i)[1]+436,40,500,pal['m'])
def draw(c,t):
    if t<D0: return world(c,t,LIGHT)
    u=io((t-D0)/.7); 
    if u<1: world(c,t,LIGHT)
    e=H*u; c.save(); p=skia.Path(); p.moveTo(0,H); p.lineTo(0,H-e*1.12); p.lineTo(W,H-e*1.0-(e>0)*0); p.lineTo(W,H); p.close(); c.clipPath(p,True); world(c,t,DARK); c.restore()
if __name__=='__main__':
    cues=[q for r in R for q in r['cues'] if q['t']<END-.05]
    print('G',G,'END',END)
    if len(sys.argv)>1: strip(draw,[i*END/72 for i in range(72)],12,'work/show_strip.png',165)
    else: render(draw,END,'showcase',cues)
