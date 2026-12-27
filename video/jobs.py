# python3 jobs.py A|B|C|D : the shots of the video, as input for final.mjs
import json,sys
F=lambda n:f"S.setMode('film');S.startShot({n})"
A=lambda f,c,x:f"S.setMode('film');S.startShot(0);for(let i=0;i<{f};i++)S.frame(1/24);S.setMode('ant',true);S.enterAnt(S.sim.ants.filter(a=>a.role==='forager'&&{c}).sort((a,b)=>Math.abs(a.p.x-{x})-Math.abs(b.p.x-{x}))[0])"
J={'A':[dict(name='c1',setup=F(9),skip=72,draw=108,rest=40),dict(name='c2',setup=F(1),skip=96,draw=146,rate=1.4)],
'B':[dict(name='c4',setup=F(4),skip=252,draw=96,rest=22),dict(name='c3',setup=F(3),skip=48,draw=72),dict(name='c7',setup=F(10),skip=190,draw=156)],
'C':[dict(name='c5full',setup=A(24,'a.item&&a.p.y>-.5',9),skip=24,draw=196)], # cut_c5.py makes c5 from this one
'D':[dict(name='c6',setup=A(24,'!a.item&&a.p.y>-.5',12),skip=66,draw=72,at={'28':'S.state.compound=true'})]}
print(json.dumps(J[sys.argv[1]]))
