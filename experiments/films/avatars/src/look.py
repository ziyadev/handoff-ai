import sys; sys.path.insert(0,'src'); from rast import *
w=sys.argv[1]
if w=='keys': grid([dict(a=a,s=s,t=0) for a in AG for s in ST],8,220,'work/keys.png')
if w=='loop':  # agent state...
    a=sys.argv[2]; Q=[]
    T=json.loads(subprocess.check_output(['node','-e',f"import('./app/agents.js').then(m=>console.log(JSON.stringify(Object.fromEntries(Object.entries(m.AGENTS['{a}'].states).map(([k,v])=>[k,v.T])))))"]))
    for s in (sys.argv[3:] or ST): Q+=[dict(a=a,s=s,t=T[s]*i/12+1e-3) for i in range(12)]
    grid(Q,12,170,f'work/loop_{a}.png')
if w=='pass': # agent from [to...]
    a,fr=sys.argv[2:4]; to=sys.argv[4:] or [s for s in ST if s!=fr]
    grid([dict(a=a,**{'from':fr},to=t,h=i/12) for t in to for i in range(13)],13,160,f'work/pass_{a}_{fr}.png')

if w=='big': # a:s:t ...
    Q=[]
    for q in sys.argv[2:]:
        p=q.split(':'); Q.append(dict(a=p[0],s=p[1],t=float(p[2])) if len(p)==3 else dict(a=p[0],**{'from':p[1]},to=p[2],h=float(p[3])))
    grid(Q,3,680,'work/big.png')

if w=='all': # every passage of an agent, 7 drawings each, 3 columns
    a=sys.argv[2]; P=[(x,y) for x in ST for y in ST if x!=y]; Q=[]
    for r in range(19):
        for c in range(3):
            k=c*19+r
            for i in range(7): Q.append(dict(a=a,**{'from':P[k][0]},to=P[k][1],h=(i+1)/8) if k<len(P) else dict(a=a,s='idle',t=0))
    grid(Q,21,95,f'work/all_{a}.png')
