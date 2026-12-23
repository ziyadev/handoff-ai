from film import *
def sheet(fn,w,h,pal,items,labels,scale=2):
    s,c=surf(w*scale,h*scale,pal['bg']); c.scale(scale,scale); L=dump([i[0] for i in items])
    for (q,x,y,z),l in zip(items,L): mark(c,l,x,y,z,pal)
    for t,x,y,sz,wt,k,al in labels: text(c,t,x,y,sz,wt,pal[k],1,al,-.02 if sz>60 else 0)
    save(s,fn)
def team(fn,st,pal,t=0.0,ts={}):
    I=[];Lb=[]
    for i,a in enumerate(AG):
        x=80+(i%2)*490; y=64+(i//2)*458; I.append((dict(a=a,s=st,t=ts.get(a,t)),x,y,400)); Lb.append((NM[i],x+28,y+440,42,500,'k',0))
    sheet(fn,1080,1920,pal,I,Lb)
W0=dict(handoff=.36,investigator=.4,fixer=.3,reviewer=.38,security=.6,release=.5,qa=.42,tests=.36)
TH=dict(handoff=.3,investigator=.4,fixer=.5,reviewer=1.2,security=.33,release=.5,qa=.55,tests=.3)
team('team.png','idle',LIGHT); team('working.png','working',LIGHT,ts=W0); team('dark.png','idle',DARK)
for n in range(4):
    I=[];Lb=[]
    for k in range(2):
        a=AG[n*2+k]; y0=84+k*925; Lb.append((NM[n*2+k],60,y0+30,58,600,'k',0))
        for j,s in enumerate(ST):
            x=44+(j%4)*250; y=y0+70+(j//4)*395; I.append((dict(a=a,s=s,t=W0[a] if s=='working' else TH[a] if s=='thinking' else 0),x,y,242)); Lb.append((WORDS[s],x+121,y+296,38,500,'m',.5))
    sheet(f'states-{n+1}.png',1080,1920,LIGHT,I,Lb)
Z=[96,48,32,24,16]; I=[];Lb=[]
for j,z in enumerate(Z): Lb.append((str(z),[60,420,625,790,935][j]+z*1.5,90,40,500,'m',.5))
for i,a in enumerate(AG):
    for j,z in enumerate(Z): I.append((dict(a=a,s='idle',t=0,small=z<=32),[60,420,625,790,935][j],130+i*322+(288-z*3)/2,z*3))
sheet('sizes.png',1080,2720,LIGHT,I,Lb,1)
# 24 px, one pixel each, enlarged 5 times
Q=[dict(a=a,s=s,t=0,small=True) for a in AG for s in ST]; s,c=surf(8*24,8*24,LIGHT['bg'])
for i,l in enumerate(dump(Q)): mark(c,l,(i%8)*24,(i//8)*24,24,LIGHT)
save(s,'work/px24.png'); Image.open('work/px24.png').resize((960,960),Image.NEAREST).save('work/px24.png')
