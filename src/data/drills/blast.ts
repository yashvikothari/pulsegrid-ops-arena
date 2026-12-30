import type { BlastScenario } from '../../types/content';

export const blastScenarios: BlastScenario[] = [
  {
    id: 'blast.nat-detach',
    title: 'Detach the private subnet NAT gateway',
    setup:
      'Prod pods run in private subnets 10.50.3.0/24 and 10.50.4.0/24. Outbound internet calls leave through the NAT gateway at 198.51.100.30. A cost review flags the NAT gateway as expensive.',
    action: 'Detach the NAT gateway from the prod private route tables.',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'The whole site goes down because users can no longer reach the cluster.',
          explanation:
            'Inbound traffic comes through the CDN and the L4 LB, not the NAT gateway. Replies to those connections flow back the same way.',
        },
        {
          id: 'b',
          text: 'User traffic keeps working, but outbound calls fail: notify-svc push sends and media-worker remote fetches time out.',
          explanation:
            'Correct. A NAT gateway only translates connections that start inside the private subnet and go to the internet. Without a route to it, those packets have nowhere to go, while inbound requests are untouched.',
        },
        {
          id: 'c',
          text: 'img-proxy can no longer read originals from S3.',
          explanation:
            'img-proxy reaches S3 through the VPC gateway endpoint, which is a private route that does not use NAT.',
        },
        {
          id: 'd',
          text: 'Nothing changes because pods talk to the internet through Traefik.',
          explanation:
            'Traefik is an ingress. It routes inbound requests to Services and does not carry outbound traffic.',
        },
      ],
      correctId: 'b',
      hints: {
        l1: 'Ask which direction of traffic the NAT gateway carries.',
        l2: 'NAT lets private hosts start connections to the internet. Connections that start outside come through the load balancer and do not need NAT.',
        l3: {
          text: 'Pick the option where inbound works but outbound calls fail.',
          why: 'Only workloads that call external APIs, such as notify-svc and media-worker, depend on the NAT gateway.',
        },
      },
    },
    affected: ['cluster-prod'],
    saferAlternative:
      'Keep the NAT gateway and cut cost by routing S3 and other AWS traffic through VPC endpoints. Check egress logs for which services still need the internet before removing anything.',
  },
  {
    id: 'blast.kubectl-edit-selfheal',
    title: 'kubectl edit under selfHeal',
    setup:
      'The notify-svc Deployment in prod is managed by the ArgoCD app notify-svc-prod with auto-sync and selfHeal on. The desired state lives in apps/notify-svc/prod/values.yaml in pulsegrid/gitops. During an incident an engineer wants more memory right now.',
    action:
      'kubectl --context=prod edit deploy/notify-svc to raise the memory limit from 256Mi to 512Mi.',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'The new limit sticks, and ArgoCD updates Git to match the cluster.',
          explanation:
            'ArgoCD never writes to Git. Git is the source of truth and the cluster is made to match it.',
        },
        {
          id: 'b',
          text: 'ArgoCD blocks the edit, so kubectl returns an error.',
          explanation:
            'ArgoCD is not an admission webhook. The Kubernetes API accepts the edit, and ArgoCD only notices it afterward.',
        },
        {
          id: 'c',
          text: 'The edit applies, then ArgoCD sees drift and reverts it to the Git value on the next reconcile, so pods go back to 256Mi.',
          explanation:
            'Correct. selfHeal makes ArgoCD compare live state to Git on every reconcile. Any difference is drift, and drift is overwritten with what Git says.',
        },
        {
          id: 'd',
          text: 'The app goes OutOfSync and stays that way until someone clicks Sync.',
          explanation:
            'That is what happens with selfHeal off. With selfHeal on, ArgoCD syncs drift back automatically.',
        },
      ],
      correctId: 'c',
      hints: {
        l1: 'Think about where the desired state lives and what selfHeal does with differences.',
        l2: 'GitOps has one source of truth. A reconcile loop compares the cluster to Git and, with selfHeal, rewrites the cluster to match.',
        l3: {
          text: 'Pick the option where the change is reverted on the next reconcile.',
          command: 'argocd app diff notify-svc-prod',
          why: 'The diff shows the live limit differs from Git. With selfHeal on, ArgoCD removes that difference.',
        },
      },
    },
    affected: ['argocd', 'cluster-prod'],
    saferAlternative:
      'Change the memory limit in apps/notify-svc/prod/values.yaml, commit, and push. ArgoCD syncs it and the fix survives every reconcile.',
  },
  {
    id: 'blast.flannel-netpol',
    title: 'Default-deny tested only on Flannel',
    setup:
      'An engineer writes a default-deny NetworkPolicy for the pulse namespace with allow rules for Traefik only. They test it on dev-k3s, which runs Flannel, and every call still works. The policy is then promoted to stage, which runs Calico.',
    action: 'Promote the default-deny NetworkPolicy from dev to stage through Git.',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'Stage behaves the same as dev because the YAML is identical.',
          explanation:
            'A NetworkPolicy is just a request. Whether it does anything depends on the CNI plugin enforcing it.',
        },
        {
          id: 'b',
          text: 'Calico rejects the policy because it was written for Flannel.',
          explanation:
            'NetworkPolicy is a standard Kubernetes resource. Calico accepts it, and Flannel accepted it too, it just ignored it.',
        },
        {
          id: 'c',
          text: 'Only ingress from the internet breaks on stage.',
          explanation:
            'The policy allows Traefik, so ingress works. What breaks is pod-to-pod and pod-to-database traffic that has no allow rule.',
        },
        {
          id: 'd',
          text: 'Calico enforces the policy, so calls the test never covered (pulse-api to auth-core, pulse-api to Postgres, DNS) are dropped on stage.',
          explanation:
            'Correct. Flannel does not enforce NetworkPolicy, so the dev test proved nothing. Calico enforces default-deny, and every flow without an allow rule is dropped.',
        },
      ],
      correctId: 'd',
      hints: {
        l1: 'Compare the CNI plugin in dev and stage.',
        l2: 'Kubernetes stores NetworkPolicy objects, but the CNI plugin is what drops packets. Flannel has no policy engine. Calico does.',
        l3: {
          text: 'Pick the option where Calico enforces the policy and untested flows break.',
          command: 'kubectl --context=stage get networkpolicy',
          why: 'The policy is present on both clusters, but only stage enforces it. A test on a non-enforcing CNI cannot catch missing allow rules.',
        },
      },
    },
    affected: ['cluster-stage', 'postgres', 'redis'],
    saferAlternative:
      'Test NetworkPolicy on a cluster whose CNI enforces it, such as stage, and add explicit allow rules for DNS and every known flow before turning on default-deny.',
  },
  {
    id: 'blast.s3-versioned-rm',
    title: 'Recursive delete on a versioned bucket',
    setup:
      'pulsegrid-media-prod has versioning Enabled. A cleanup script is meant to clear a test prefix but has the wrong path. It is about to delete every object in the bucket.',
    action: 'aws s3 rm s3://pulsegrid-media-prod/ --recursive',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'Every object gets a delete marker. Images vanish from the site, but the old versions remain, so data is recoverable and storage cost stays the same.',
          explanation:
            'Correct. On a versioned bucket a plain delete does not remove bytes. It adds a delete marker as the newest version, so GETs return 404 while every old version still exists and is billed.',
        },
        {
          id: 'b',
          text: 'All images are permanently deleted and storage cost drops to zero.',
          explanation:
            'That is what happens on an unversioned bucket such as pulsegrid-media-stage. Versioning keeps the previous versions.',
        },
        {
          id: 'c',
          text: 'S3 refuses the command because versioning is on.',
          explanation:
            'Versioning does not block deletes. It changes what a delete means: a new marker instead of removal.',
        },
        {
          id: 'd',
          text: 'Nothing visible changes because the CDN keeps serving every image forever.',
          explanation:
            'The CDN serves cached copies only until they expire. Uncached and expired images go back to the origin and get 404.',
        },
      ],
      correctId: 'a',
      hints: {
        l1: 'Check whether the bucket keeps old versions.',
        l2: 'With versioning, a delete without a version id writes a delete marker on top. The data underneath is untouched.',
        l3: {
          text: 'Pick the option with delete markers, recoverable data, and unchanged storage cost.',
          command: 'aws s3api get-bucket-versioning --bucket pulsegrid-media-prod',
          why: 'Status Enabled means deletes create markers. Removing the markers with delete-object and a version id restores the objects.',
        },
      },
    },
    affected: ['s3', 'cdn-waf', 'users'],
    saferAlternative:
      'Run the command with --dryrun first and scope it to the exact prefix. Use lifecycle rules to expire noncurrent versions on purpose instead of deleting by hand.',
  },
  {
    id: 'blast.waf-block',
    title: 'WAF rule from Log to Block',
    setup:
      'A new WAF rule flags long query strings. In Log mode it has matched some signed image URLs from img-proxy, which are known false positives. Security wants it blocking today.',
    action: 'Switch the WAF rule from Log to Block on the CDN edge.',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'Only attack traffic is blocked, because the rule has already been tested in Log mode.',
          explanation:
            'Log mode showed false positives. Block mode applies to the same matches, so the legit requests are blocked too.',
        },
        {
          id: 'b',
          text: 'Legit signed image URLs get 403 at the edge. Clients retry, which raises edge request rate, and users see broken images.',
          explanation:
            'Correct. A WAF rule acts on every request it matches. The false positives that were only logged are now blocked, and client retries add load at the edge.',
        },
        {
          id: 'c',
          text: 'Traefik starts returning 502 for all API calls.',
          explanation:
            'The rule only matches image URLs with long signed query strings. API calls do not match and reach Traefik as before.',
        },
        {
          id: 'd',
          text: 'Postgres load rises because blocked requests hit the database.',
          explanation:
            'Blocked requests stop at the edge. They never reach the origin, let alone the database.',
        },
      ],
      correctId: 'b',
      hints: {
        l1: 'What did Log mode already tell you about the rule?',
        l2: 'Log and Block use the same match logic. Block only changes the action, so every logged match becomes a rejected request.',
        l3: {
          text: 'Pick the option where signed image URLs are blocked and clients retry.',
          command: 'curl -I https://pulsegrid.sim/imgproxy/w_640/hero.jpg',
          why: 'A 403 from the edge on a valid image URL confirms the false positive is now blocking.',
        },
      },
    },
    affected: ['cdn-waf', 'users'],
    saferAlternative:
      'Add an exception for the signed img-proxy URL pattern, confirm the false positives stop in Log mode, then switch to Block.',
  },
  {
    id: 'blast.pvc-delete',
    title: 'Delete a PVC with reclaimPolicy Delete',
    setup:
      'A stage Postgres test instance stores data on a PersistentVolumeClaim. Its StorageClass has reclaimPolicy: Delete. An engineer wants to free the namespace before a rebuild.',
    action: 'kubectl --context=stage delete pvc data-pg-test-0',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'The PVC is removed but the volume is kept, so a new PVC reattaches the old data.',
          explanation:
            'That is reclaimPolicy: Retain. With Delete, the volume does not outlive its claim.',
        },
        {
          id: 'b',
          text: 'Kubernetes refuses because a pod is using the volume.',
          explanation:
            'Protection only delays deletion until the pod lets go. When the pod is gone, the PVC and the volume are deleted.',
        },
        {
          id: 'c',
          text: 'The data moves to S3 automatically.',
          explanation:
            'Kubernetes has no automatic backup on delete. Backups to pulsegrid-backups must be set up separately.',
        },
        {
          id: 'd',
          text: 'Once the PVC is released, the bound PersistentVolume and the cloud disk behind it are deleted, and the data is gone.',
          explanation:
            'Correct. reclaimPolicy: Delete tells the provisioner to destroy the underlying disk when the claim is released. There is no undo.',
        },
      ],
      correctId: 'd',
      hints: {
        l1: 'Look at what the StorageClass says should happen to the disk after its claim goes away.',
        l2: 'A PVC is a claim on a volume. The reclaim policy decides the volume fate: Retain keeps the disk, Delete destroys it.',
        l3: {
          text: 'Pick the option where the volume and its data are deleted.',
          command: 'kubectl --context=stage get pvc',
          why: 'The PVC list shows the StorageClass in use. Its reclaimPolicy Delete means the disk dies with the claim.',
        },
      },
    },
    affected: ['cluster-stage'],
    saferAlternative:
      'Take a backup to pulsegrid-backups first, or patch the PersistentVolume to reclaimPolicy: Retain before deleting the PVC.',
  },
  {
    id: 'blast.pdb-drain',
    title: 'PDB minAvailable equal to replicas',
    setup:
      'auth-core in prod runs 3 replicas. Its PodDisruptionBudget sets minAvailable: 3. A node needs a kernel patch tonight.',
    action: 'kubectl --context=prod drain node prod-a-2 --ignore-daemonsets',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'The drain evicts all pods at once and auth-core has a short outage.',
          explanation:
            'Drain uses the eviction API, which respects the PDB. It will not evict below minAvailable.',
        },
        {
          id: 'b',
          text: 'The drain hangs on the auth-core pod. The PDB allows 0 disruptions, so every eviction is refused and the node never empties.',
          explanation:
            'Correct. Allowed disruptions are current healthy pods minus minAvailable, which is 3 minus 3, so 0. The eviction API keeps returning 429 and drain retries forever.',
        },
        {
          id: 'c',
          text: 'Kubernetes starts a 4th replica first, then evicts the old one.',
          explanation:
            'Eviction does not scale up. A new pod only appears after an old one is evicted, which the PDB forbids here.',
        },
        {
          id: 'd',
          text: 'The PDB is ignored for drains.',
          explanation:
            'kubectl drain is exactly the voluntary disruption that a PDB is built to limit.',
        },
      ],
      correctId: 'b',
      hints: {
        l1: 'Work out how many auth-core pods the PDB lets you take down.',
        l2: 'A PDB limits voluntary evictions. Allowed disruptions equal healthy pods minus minAvailable.',
        l3: {
          text: 'Pick the option where the drain hangs with 0 allowed disruptions.',
          command: 'kubectl --context=prod get pdb',
          why: 'ALLOWED DISRUPTIONS shows 0, so no auth-core pod can be evicted and drain waits forever.',
        },
      },
    },
    affected: ['cluster-prod'],
    saferAlternative:
      'Set minAvailable to 2 or use maxUnavailable: 1, so one pod can move at a time while the others keep serving.',
  },
  {
    id: 'blast.next-public-env',
    title: 'Change NEXT_PUBLIC_API_URL at runtime',
    setup:
      'pulse-web is a Next.js app. Its browser code calls the URL in NEXT_PUBLIC_API_URL. The team wants stage to call https://api.stage.pulsegrid.sim instead of the prod API.',
    action:
      'Update NEXT_PUBLIC_API_URL in the pulse-web Kubernetes Secret on stage and restart the pods, without rebuilding the image.',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'Browsers on stage still call the old API URL, because the value was inlined into the JavaScript bundle at build time.',
          explanation:
            'Correct. Next.js replaces NEXT_PUBLIC_ variables with literal strings during the build. The shipped bundle has the old URL baked in, so a runtime Secret cannot change it.',
        },
        {
          id: 'b',
          text: 'Browsers call the new URL right after the pods restart.',
          explanation:
            'The browser runs the prebuilt bundle. It never reads the pod environment, so the restart changes nothing for client code.',
        },
        {
          id: 'c',
          text: 'pulse-web fails to start because the Secret changed.',
          explanation: 'The pod starts fine. The new value just goes unused by the browser bundle.',
        },
        {
          id: 'd',
          text: 'The CDN rewrites the URL for stage users.',
          explanation:
            'The CDN caches and filters responses. It does not rewrite strings inside JavaScript files.',
        },
      ],
      correctId: 'a',
      hints: {
        l1: 'Ask when the browser code reads this variable: at build time or at run time.',
        l2: 'Code that runs in the browser cannot read server env vars. Next.js solves this by copying NEXT_PUBLIC_ values into the bundle when it builds.',
        l3: {
          text: 'Pick the option where browsers keep the old URL until a rebuild.',
          why: 'Only a new build with the new value produces a bundle that contains the stage API URL.',
        },
      },
    },
    affected: ['cluster-stage', 'users'],
    saferAlternative:
      'Build a separate image per environment with the right NEXT_PUBLIC_API_URL, or serve the API URL from a runtime config endpoint that the browser fetches.',
  },
  {
    id: 'blast.pat-leak',
    title: 'Org-wide CI PAT leaks',
    setup:
      'CI uses a personal access token pat_FAKE_0001 with write scope on every repo in the pulsegrid org. It appears in a public build log. ArgoCD deploys prod from pulsegrid/gitops with auto-sync on.',
    action: 'Nobody notices the leak for a day.',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'The attacker can only read source code.',
          explanation: 'The token has write scope, so the attacker can push, not just read.',
        },
        {
          id: 'b',
          text: 'Branch names hide the token, so nothing happens.',
          explanation:
            'A token is a credential. Anyone who has it can use it, wherever they found it.',
        },
        {
          id: 'c',
          text: 'The attacker can push to every repo, including pulsegrid/gitops, and ArgoCD auto-syncs their change into prod.',
          explanation:
            'Correct. ArgoCD trusts whatever is in Git. Write access to the gitops repo is write access to prod, so an attacker can change an image tag and get their code deployed.',
        },
        {
          id: 'd',
          text: 'ArgoCD detects the attacker and refuses to sync.',
          explanation:
            'ArgoCD cannot tell a malicious commit from a normal one. It syncs any change on the tracked branch.',
        },
      ],
      correctId: 'c',
      hints: {
        l1: 'List what the token can write to, then ask which repo controls prod.',
        l2: 'In GitOps the Git repo is the deploy button. Anyone who can push to it can deploy.',
        l3: {
          text: 'Pick the option where the attacker pushes to pulsegrid/gitops and ArgoCD deploys it.',
          command: 'git log',
          why: 'git log on pulsegrid/gitops shows who pushed what. Any unknown commit there is already a prod change.',
        },
      },
    },
    affected: ['argocd', 'cluster-dev', 'cluster-stage', 'cluster-prod'],
    saferAlternative:
      'Use short-lived, per-repo tokens for CI, protect the gitops main branch with required reviews, and revoke a leaked token at once.',
  },
  {
    id: 'blast.cardinality-retention',
    title: 'Label cardinality explosion',
    setup:
      'A new release of pulse-api adds a user_id label to its request metrics. Prometheus on the Obs-VM has a time cap of 30 d and a size cap of 10 GB. The series count climbs fast.',
    action: 'Leave the release running for the week.',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'Prometheus keeps 30 days of data and just uses more disk.',
          explanation:
            'The size cap is a hard limit. Prometheus enforces whichever cap is hit first.',
        },
        {
          id: 'b',
          text: 'Prometheus drops only the new user_id series.',
          explanation:
            'Retention is block-based and by age. It cannot pick out one label; it deletes whole old blocks.',
        },
        {
          id: 'c',
          text: 'Grafana dashboards stop working completely.',
          explanation:
            'Recent data is still there, so dashboards still draw. Queries just get slower and long ranges come back empty.',
        },
        {
          id: 'd',
          text: 'The 10 GB size cap is hit before 30 days, so Prometheus deletes the oldest blocks and retention falls to a few days.',
          explanation:
            'Correct. Each unique label combination is a new series. More series means more bytes per day, so the size cap fills first and old history is deleted to stay under it.',
        },
      ],
      correctId: 'd',
      hints: {
        l1: 'Two retention limits exist. Which one fills first when data per day grows?',
        l2: 'Every new label value creates a new series. Prometheus deletes the oldest blocks when either the time cap or the size cap is reached.',
        l3: {
          text: 'Pick the option where the size cap wins and history shrinks to days.',
          command: 'docker stats',
          why: 'Prometheus memory and disk use rise with series count. That growth is what fills the 10 GB cap early.',
        },
      },
    },
    affected: ['prometheus', 'grafana', 'otel'],
    saferAlternative:
      'Never use unbounded values like user_id as labels. Drop the label with a relabel rule in the Collector or Prometheus and keep per-user detail in traces or logs.',
  },
  {
    id: 'blast.versioning-suspend',
    title: 'Suspend versioning to stop backup growth',
    setup:
      'pulsegrid-backups has versioning Enabled. The backup-retention CronJob runs aws s3 rm on dumps older than 7 days, but the bucket keeps growing, and bucket-quota-monitor now times out listing hundreds of thousands of versions.',
    action: 'Suspend versioning on pulsegrid-backups to stop the growth.',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'S3 deletes all the noncurrent versions, and the bucket shrinks right away.',
          explanation:
            'Suspending versioning only changes how new writes and deletes behave. Versions that already exist stay stored and billed.',
        },
        {
          id: 'b',
          text: 'Nothing changes at all, because S3 ignores a suspend on a bucket that already has versions.',
          explanation:
            'S3 does apply the suspend. From then on, new writes and deletes act on a null version instead of keeping history.',
        },
        {
          id: 'c',
          text: 'Old versions stay and keep costing storage, the monitor still times out, and new dumps lose delete protection.',
          explanation:
            'Correct. Suspend is not a cleanup. The noncurrent versions remain, and any new overwrite or delete now destroys the only copy, so a bad job or a mistake can wipe backups.',
        },
        {
          id: 'd',
          text: 'The backup-retention job starts failing because rm is not allowed on a suspended bucket.',
          explanation:
            'DeleteObject works on a suspended bucket. The job keeps running; its deletes simply stop being recoverable.',
        },
      ],
      correctId: 'c',
      hints: {
        l1: 'Ask whether suspending versioning touches versions that already exist.',
        l2: 'Versioning state controls what happens to future writes and deletes. Removing old noncurrent versions needs a lifecycle rule or explicit deletes of each version id.',
        l3: {
          text: 'Pick the option where old versions stay and delete protection is lost.',
          command: 'aws s3api get-bucket-lifecycle-configuration --bucket pulsegrid-backups',
          why: 'The bucket has no rule for noncurrent versions. That missing rule is the real cause of the growth, not versioning itself.',
        },
      },
    },
    affected: ['s3'],
    saferAlternative:
      'Keep versioning Enabled and add a lifecycle rule with NoncurrentVersionExpiration (for example 30 days) and ExpiredObjectDeleteMarker. S3 then removes old versions on its own while recent deletes stay recoverable.',
  },
  {
    id: 'blast.retain-pv-orphan',
    title: 'Delete old PVCs with a Retain policy',
    setup:
      'Prod has 3 old PVCs left over from a removed workload. Their PVs have reclaimPolicy: Retain. A cleanup ticket asks to remove unused storage.',
    action:
      'kubectl delete the 3 PVCs, see them disappear from kubectl get pvc, and close the ticket.',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'The PVs move to Released, and the 3 cloud volumes still exist and still bill every month.',
          explanation:
            'Correct. Retain means Kubernetes never deletes the backing volume. The PV is kept in Released state until someone deletes it and the volume by hand.',
        },
        {
          id: 'b',
          text: 'The PVs and their cloud volumes are deleted along with the PVCs.',
          explanation:
            'That is the Delete reclaim policy. With Retain, removing the claim leaves the volume in place on purpose, so data is not lost by mistake.',
        },
        {
          id: 'c',
          text: 'The PVs go back to Available, and new PVCs will bind to them and reuse the old data.',
          explanation:
            'A Released PV still holds a claimRef to the old PVC, so new claims do not bind to it until an admin clears it.',
        },
        {
          id: 'd',
          text: 'The delete is refused because Retain blocks PVC deletion.',
          explanation:
            'Retain only controls what happens to the volume afterward. What blocks a PVC delete is a pod still using it, through the pvc-protection finalizer.',
        },
      ],
      correctId: 'a',
      hints: {
        l1: 'A PVC and a PV are two objects. Ask which one the reclaim policy is about.',
        l2: 'The PVC is a claim, and the PV points at a real cloud volume. reclaimPolicy decides what happens to that volume when the claim goes away: Delete removes it, Retain keeps it.',
        l3: {
          text: 'Pick the option where the PVs are Released and the volumes keep billing.',
          command: 'kubectl --context=prod get pv',
          why: 'The list shows the 3 PVs in Released with reclaim policy Retain. Each one still maps to a volume that costs money.',
        },
      },
    },
    affected: ['cluster-prod'],
    saferAlternative:
      'Check Used By in kubectl describe pvc first. After deleting the PVCs, confirm the PVs show Released, take a snapshot if the data might be needed, then delete each PV and its cloud volume.',
  },
  {
    id: 'blast.tsdb-size-cap',
    title: 'Raise the Prometheus size cap past the disk',
    setup:
      'Prometheus on obs-vm-01 has retention_time 180d and retention_size 80GB on a 200GB disk. High-cardinality histograms fill 80GB in about 25 days, so a 30-day SLO query has no data for the start of its window and times out.',
    action: 'Raise retention_size from 80GB to 400GB to "get 180 days back".',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'Prometheus refuses to start because the cap is larger than the disk.',
          explanation:
            'Prometheus does not compare retention_size to the disk size. It accepts the value and keeps writing.',
        },
        {
          id: 'b',
          text: '180 days of history come back at once.',
          explanation:
            'Blocks already deleted by the old cap are gone. A bigger cap can only keep more of what is written from now on.',
        },
        {
          id: 'c',
          text: 'Prometheus compresses old blocks harder so 180 days fit in 200GB.',
          explanation:
            'There is no cap-driven extra compression. Block size depends on the number of series and samples.',
        },
        {
          id: 'd',
          text: 'The size cap is never reached, so the disk fills to 100% in about two months and Prometheus stops ingesting.',
          explanation:
            'Correct. At about 3.2GB a day, 200GB is full long before 400GB. When writes fail, the head and WAL cannot be saved, so new samples are lost and the VM can break.',
        },
      ],
      correctId: 'd',
      hints: {
        l1: 'Compare the new cap with the size of the disk.',
        l2: 'A retention cap only protects the disk if it is smaller than the disk. If data per day stays the same, a larger cap just moves the failure from "short history" to "disk full".',
        l3: {
          text: 'Pick the option where the disk fills before the cap is hit.',
          command: 'tsh ssh obs-vm-01 -- curl -s localhost:9090/api/v1/status/tsdb',
          why: 'The TSDB status shows which metrics have the most series. Cutting those lowers bytes per day, which is the real fix.',
        },
      },
    },
    affected: ['prometheus', 'grafana'],
    saferAlternative:
      'Keep the 80GB cap and drop apiserver_request_duration_seconds_bucket and traces_spanmetrics_duration_seconds_bucket with metric_relabel_configs in ops/obs-vm/prometheus.yml. Fewer series per day means the same cap holds more days.',
  },
  {
    id: 'blast.ufw-manual-edit',
    title: 'Hand-typed UFW rule during an incident',
    setup:
      'Stage collectors in 10.50.2.0/24 cannot send OTLP to port 4317 on obs-vm-01. The VM is configured from pulsegrid/gitops by the ansible-reconcile systemd timer, which runs /opt/ops/reconcile.sh every hour.',
    action:
      'Run tsh ssh obs-vm-01 -- sudo ufw allow from 10.50.2.0/24 to any port 4317, see stage traces arrive, and close the ticket.',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'The rule stays forever, because UFW saves rules to disk.',
          explanation:
            'UFW does save the rule, but the reconcile run resets UFW to the rules in host_vars. Saving to disk does not protect it from that.',
        },
        {
          id: 'b',
          text: 'Stage telemetry works until the next hourly reconcile, which resets UFW to git and drops it again.',
          explanation:
            'Correct. Ansible renders UFW from ufw_rules in ops/ansible/host_vars/obs-vm-01.yml. The hand-typed rule is not there, so the next run removes it and the incident comes back.',
        },
        {
          id: 'c',
          text: 'ArgoCD sees the drift on the VM and reverts the rule within minutes.',
          explanation:
            'ArgoCD only manages Kubernetes objects. The VM is reset by the Ansible timer, not by ArgoCD.',
        },
        {
          id: 'd',
          text: 'Ansible copies the new rule back into git on its next run.',
          explanation:
            'Reconcile is one-way. It applies git to the host and never writes host changes back to git.',
        },
      ],
      correctId: 'b',
      hints: {
        l1: 'Ask what else changes the firewall on obs-vm-01, and how often.',
        l2: 'A reconcile loop makes the host match git on every run. Any change made only on the host is drift, and drift is removed.',
        l3: {
          text: 'Pick the option where the rule is lost on the next reconcile.',
          command: 'tsh ssh obs-vm-01 -- systemctl status ansible-reconcile',
          why: 'The timer status shows when the next run is. That run applies host_vars, which does not have the rule.',
        },
      },
    },
    affected: ['otel', 'cluster-stage', 'grafana'],
    saferAlternative:
      'Keep the hand rule only as a stopgap, and in the same incident commit the rule to ufw_rules in ops/ansible/host_vars/obs-vm-01.yml. Close the ticket after a reconcile run has applied it from git.',
  },
  {
    id: 'blast.secret-no-restart',
    title: 'Patch a rotated Secret without a restart',
    setup:
      'The push provider rotated the notify-webhook token. The Secret notify-webhook in prod (keys token and url) is managed outside git. notify-svc reads the token as an environment variable when its container starts.',
    action:
      'kubectl --context=prod patch secret notify-webhook with the new token and do not restart notify-svc.',
    question: {
      prompt: 'What happens next?',
      options: [
        {
          id: 'a',
          text: 'Running notify-svc pods keep sending the old token and get 401s until each pod restarts for some other reason.',
          explanation:
            'Correct. An env var is copied into the process at start. Updating the Secret changes etcd, not the memory of processes that are already running.',
        },
        {
          id: 'b',
          text: 'Kubernetes restarts notify-svc pods on its own when a Secret they use changes.',
          explanation:
            'Kubernetes does not restart pods when a Secret changes. A restart has to come from a rollout or a tool built for that.',
        },
        {
          id: 'c',
          text: 'ArgoCD selfHeal reverts the Secret to the old token.',
          explanation:
            'The Secret is not in git, so ArgoCD does not manage it and has nothing to revert to.',
        },
        {
          id: 'd',
          text: 'The pods pick up the new token within a minute, the same way a mounted file updates.',
          explanation:
            'Mounted Secret files can update in place, but env vars never do. notify-svc reads an env var.',
        },
      ],
      correctId: 'a',
      hints: {
        l1: 'Ask when notify-svc reads the token: once at start, or on every call?',
        l2: 'Environment variables are fixed when a container starts. The Secret object can change, but running processes still hold the old copy.',
        l3: {
          text: 'Pick the option where running pods keep the old token.',
          command: 'kubectl --context=prod rollout restart deploy/notify-svc',
          why: 'This is the missing step. New pods read the env var from the updated Secret.',
        },
      },
    },
    affected: ['cluster-prod'],
    saferAlternative:
      'After the patch, run kubectl rollout restart deploy/notify-svc and check that calls succeed. Also move the notify-digest CronJob off its plaintext webhookUrl to webhookSecretRef: { name: notify-webhook, key: url }.',
  },
];
