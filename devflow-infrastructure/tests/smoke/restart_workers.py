import json
import subprocess
import time

from incident_flow import ROOT, call

pending = next(t for t in call('/api/v1/tickets') if t['status'] == 'PENDING_APPROVAL')
before = call('/api/v1/tickets/' + pending['id'])
subprocess.run(['docker','compose','restart','ai-worker','workflow-worker'], cwd=ROOT/'docker', check=True)
for _ in range(30):
    try:
        after = call('/api/v1/tickets/' + pending['id'])
        assert after == before
        break
    except (OSError, AssertionError):
        time.sleep(1)
else:
    raise AssertionError('Review state unavailable after worker restart')
print(json.dumps({'status':'passed','checks':['pending-review-survives-restart'], 'ticket_id':pending['id']}))
