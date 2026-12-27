# python3 cut_c5.py : out/c5full -> out/c5. Cuts from the ant coming towards the lens to the rim of the hole, with an 8-frame dissolve,
# which leaves out the moments when a passing ant is so close to the camera that she turns see-through. Needs ImageMagick (convert).
import os,shutil,subprocess
shutil.rmtree('out/c5',ignore_errors=True); os.makedirs('out/c5'); X=8; a=list(range(0,52)); b=list(range(89,196)); n=0
f=lambda i:f'out/c5full/{i:04d}.jpg'
for i in a[:-X]: shutil.copy(f(i),f'out/c5/{n:04d}.jpg'); n+=1
for k in range(X):
    t=(k+1)/(X+1); t=t*t*(3-2*t); subprocess.run(['convert',f(a[len(a)-X+k]),f(b[k]),'-define',f'compose:args={t*100:.1f}','-compose','blend','-composite','-quality','98',f'out/c5/{n:04d}.jpg'],check=True); n+=1
for i in b[X:]: shutil.copy(f(i),f'out/c5/{n:04d}.jpg'); n+=1
print(n,'frames')
