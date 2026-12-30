import type { ConceptDef } from '../../types/content';

export const k8sConcepts: ConceptDef[] = [
  {
    id: 'k8s.requests-limits',
    pillar: 'k8s',
    title: 'Requests vs limits: CPU throttling vs memory OOMKill',
    mentalModel:
      'The scheduler places a pod on a node using its requests: the CPU and memory it is promised. Limits are the ceiling the kernel enforces while the container runs, and the two resources behave differently at that ceiling. CPU can be slowed down. A container at its CPU limit is throttled: it waits for the next time slice, so latency rises but the process keeps running. Memory cannot be slowed down. A container that goes past its memory limit is killed by the kernel OOM killer and restarts with exit code 137 (128 plus signal 9). Low requests with high limits let a node be overcommitted.',
    diagram: {
      steps: [
        { id: 'sched', label: 'Scheduler', sub: 'fits pod by requests' },
        { id: 'node', label: 'Node', sub: 'allocatable 4 CPU / 8 Gi' },
        { id: 'cgroup', label: 'cgroup limits', sub: 'cpu 500m, memory 512Mi' },
        { id: 'app', label: 'media-worker container', sub: 'using 480Mi' },
      ],
      links: ['places pod', 'applies limits', 'enforces at runtime'],
      broken: {
        down: ['app'],
        sub: {
          cgroup: 'memory limit exceeded, SIGKILL',
          app: 'OOMKilled, exit 137, restarting',
        },
        note: 'Memory over the limit cannot be throttled, so the kernel kills the container and it restarts.',
      },
    },
    breaks: {
      toggleLabel: 'Set the memory limit below the real working set',
      whatBreaks:
        'media-worker restarts every few minutes. kubectl describe pod shows Last State Terminated, Reason OOMKilled, Exit Code 137.',
      mechanism:
        'The cgroup memory limit is a hard cap. When the container tries to allocate past it, the kernel cannot pause it the way it pauses CPU, so it kills the process.',
    },
    check: {
      prompt:
        'pulse-api p99 latency doubled. There are no restarts, and `kubectl top pod` shows CPU flat at 500m, which equals its limit. What is happening?',
      options: [
        {
          id: 'a',
          text: 'The pods are being OOMKilled.',
          explanation:
            'An OOMKill ends the process and shows up as a restart with exit 137. There are no restarts here.',
        },
        {
          id: 'b',
          text: 'The CPU request is too high, so the scheduler keeps evicting the pods.',
          explanation:
            'Requests affect placement when a pod is scheduled. The scheduler does not evict running pods for using CPU.',
        },
        {
          id: 'c',
          text: 'The containers are CPU-throttled at their limit, so work waits for the next time slice and requests queue.',
          explanation:
            'Correct. Usage pinned at the limit with no restarts is the sign of throttling. CPU is slowed, not killed, so latency rises.',
        },
        {
          id: 'd',
          text: 'The node is out of memory.',
          explanation:
            'Node memory pressure would cause evictions or OOMKills, which mean restarts. The CPU number at the limit is the real clue.',
        },
      ],
      correctId: 'c',
      hints: {
        l1: 'Compare the CPU usage number with the configured limit, and note what did not happen.',
        l2: 'CPU at the limit is throttled: the process waits but lives. Memory past the limit is killed and restarts. No restarts plus CPU at the limit points to one of these.',
        l3: {
          text: 'pulse-api is CPU-throttled. Raise the CPU limit or add replicas.',
          command: 'kubectl --context=prod top pod -l app=pulse-api',
          why: 'top shows live CPU per pod. Usage flat at exactly the limit means the kernel is capping it.',
        },
      },
    },
    links: { drills: ['cmd.oom-restart', 'cmd.cpu-throttle'], missions: ['m2-cni-split'] },
  },
  {
    id: 'k8s.multi-cluster',
    pillar: 'k8s',
    title: 'Multi-cluster topology: dev k3s vs managed stage and prod',
    mentalModel:
      'PulseGrid runs three separate Kubernetes clusters, so a mistake in one cannot take down another. dev-k3s is a small k3s cluster on a VM that is cheap to break. stage and prod are managed clusters with their own control planes and nodes. One ArgoCD, installed on dev-k3s, watches the pulsegrid/gitops repo and applies desired state to all three through apps such as pulse-api-prod. kubectl talks to one cluster at a time through --context. Because delivery runs from dev, a dev-k3s outage leaves prod serving traffic but stops every deploy in every environment.',
    diagram: {
      steps: [
        { id: 'git', label: 'pulsegrid/gitops', sub: 'apps/pulse-api/prod/values.yaml' },
        { id: 'argocd', label: 'ArgoCD', sub: 'on dev-k3s, manages dev, stage, prod' },
        { id: 'api', label: 'prod API server', sub: 'managed control plane' },
        { id: 'prod', label: 'prod workloads', sub: 'pulse-api Rollout, Cilium' },
      ],
      links: ['reads desired state', 'applies via kube API', 'reconciles pods'],
      broken: {
        down: ['argocd'],
        cut: [0, 1],
        sub: { prod: 'still serving, but frozen at last sync' },
        note: 'Prod keeps running its last state, but no app in any environment can sync until dev-k3s is back.',
      },
    },
    breaks: {
      toggleLabel: 'Power off the dev-k3s VM',
      whatBreaks:
        'Users see no outage. But every ArgoCD app is unreachable, merges to pulsegrid/gitops never deploy, and a prod hotfix is stuck in git.',
      mechanism:
        'Each cluster runs workloads on its own nodes, so prod serves without ArgoCD. Reconciliation happens only inside ArgoCD, and ArgoCD lives on dev-k3s, so delivery to all environments stops with it.',
    },
    check: {
      prompt: 'dev-k3s goes down in the middle of a prod incident. What is the impact on prod?',
      options: [
        {
          id: 'a',
          text: 'Prod keeps serving, but you cannot ship a fix through ArgoCD until dev-k3s returns.',
          explanation:
            'Correct. Prod pods run on prod nodes with their own control plane. Only the delivery path, which runs on dev-k3s, is gone.',
        },
        {
          id: 'b',
          text: 'Prod goes down, because ArgoCD runs the prod pods.',
          explanation:
            'ArgoCD applies manifests. The prod control plane and nodes run the pods and do not depend on ArgoCD to keep them up.',
        },
        {
          id: 'c',
          text: 'Nothing changes, because stage and prod each have their own ArgoCD.',
          explanation:
            'There is a single ArgoCD, on dev-k3s. Losing dev-k3s removes it for every environment.',
        },
        {
          id: 'd',
          text: 'Prod pods restart to match the last version in git.',
          explanation:
            'Nothing is reconciling while ArgoCD is down. Live state just stays where it was.',
        },
      ],
      correctId: 'a',
      hints: {
        l1: 'Separate two questions: who runs the prod pods, and who changes them.',
        l2: 'Each cluster has its own control plane that keeps pods running. ArgoCD only pushes changes, and there is one ArgoCD, on dev-k3s.',
        l3: {
          text: 'Prod keeps serving. Deploys are blocked until dev-k3s and ArgoCD are back.',
          command: 'argocd app list',
          why: 'With ArgoCD down this fails, while prod traffic stays healthy. That shows the split between runtime and delivery.',
        },
      },
    },
    links: {
      drills: ['cmd.argocd-diff', 'blast.kubectl-edit-selfheal'],
      missions: ['m1-selfheal-trap'],
    },
  },
  {
    id: 'k8s.cni-netpol',
    pillar: 'k8s',
    title: 'CNI differences: Flannel does not enforce NetworkPolicy, Calico and Cilium do',
    mentalModel:
      'A NetworkPolicy is an object stored in the Kubernetes API, for example "only pulse-api may reach auth-core on 8080". Kubernetes itself does not filter packets. The CNI plugin, which wires up pod networking, must read the policy and program the packet rules on each node. Flannel on dev-k3s only builds the overlay network and ignores NetworkPolicy, so every pod can still reach every other pod. Calico on stage and Cilium on prod do enforce it. The same YAML therefore does nothing in dev and blocks traffic in stage. A policy that passed in dev was never really tested.',
    diagram: {
      steps: [
        { id: 'yaml', label: 'NetworkPolicy', sub: 'default-deny + allow pulse-api' },
        { id: 'api', label: 'Kube API', sub: 'stores the object' },
        { id: 'cni', label: 'CNI plugin', sub: 'Calico on stage' },
        { id: 'rules', label: 'Node packet rules', sub: 'programmed from policy' },
        { id: 'pod', label: 'auth-core Pod', sub: 'only pulse-api allowed' },
      ],
      links: ['kubectl apply', 'watched by CNI', 'programs', 'filters traffic'],
      broken: {
        cut: [1],
        sub: {
          cni: 'Flannel on dev-k3s, ignores policy',
          rules: 'none created',
          pod: 'reachable from every pod',
        },
        note: 'The policy object exists, but nothing turns it into packet rules.',
      },
    },
    breaks: {
      toggleLabel: 'Test the policy only on Flannel dev-k3s',
      whatBreaks:
        'In dev the policy seems fine because nothing breaks. After promotion, Calico on stage enforces it and a forgotten flow such as notify-svc to auth-core starts timing out.',
      mechanism:
        'Kubernetes stores NetworkPolicy but leaves enforcement to the CNI. Flannel has no policy engine, so dev never dropped a packet and hid the missing allow rule.',
    },
    check: {
      prompt:
        'You apply the same default-deny NetworkPolicy to dev-k3s and stage. `kubectl get networkpolicy` lists it in both. In dev, notify-svc still reaches auth-core. In stage it cannot. Why?',
      options: [
        {
          id: 'a',
          text: 'The dev copy has a typo in its pod selector.',
          explanation:
            'The same YAML was applied to both. A selector typo would behave the same way in both clusters, given the same enforcement.',
        },
        {
          id: 'b',
          text: 'NetworkPolicies take time to apply, and dev has not caught up yet.',
          explanation:
            'Enforcing CNIs apply policy within seconds. Waiting will not make Flannel start filtering.',
        },
        {
          id: 'c',
          text: 'The stage cloud firewall blocks traffic between pods.',
          explanation:
            'Cloud firewalls filter at the node and subnet level. They do not know which pod is notify-svc and which is auth-core.',
        },
        {
          id: 'd',
          text: 'Flannel on dev-k3s ignores NetworkPolicy, while Calico on stage enforces it.',
          explanation:
            'Correct. The object exists in both clusters, but only a CNI with a policy engine turns it into packet rules.',
        },
      ],
      correctId: 'd',
      hints: {
        l1: 'The policy object is identical. Look at what differs between the two clusters underneath it.',
        l2: 'Kubernetes stores NetworkPolicy but never filters packets. The CNI plugin enforces it, and not every CNI can.',
        l3: {
          text: 'The CNI differs: Flannel does not enforce, Calico does. Test policies on stage before promotion.',
          command: 'kubectl --context=stage get networkpolicy',
          why: 'Listing the policy on stage shows what Calico is enforcing. The same list on dev proves only that the object exists.',
        },
      },
    },
    links: { drills: ['blast.flannel-netpol'], missions: ['m2-cni-split'] },
  },
  {
    id: 'k8s.statefulsets',
    pillar: 'k8s',
    title: 'StatefulSets: stable identity and ordered pods',
    mentalModel:
      'A Deployment treats pods as interchangeable. They get random names, start in any order, and share one template with no disk of their own. That fits stateless services like pulse-api. Clustered stores such as ClickHouse for events-olap need more. Each member must keep the same name, DNS entry, and disk across restarts, and members often start in order so the first one can lead. A StatefulSet gives each pod an ordinal name like events-olap-0, a stable DNS name through a headless Service, and its own PVC that is reattached when the pod is rescheduled.',
    diagram: {
      steps: [
        { id: 'sts', label: 'StatefulSet', sub: 'events-olap, replicas: 3' },
        { id: 'p0', label: 'events-olap-0', sub: 'own PVC, starts first' },
        { id: 'p1', label: 'events-olap-1', sub: 'waits for -0 Ready' },
        { id: 'p2', label: 'events-olap-2', sub: 'waits for -1 Ready' },
      ],
      links: ['creates -0', 'then -1', 'then -2'],
      broken: {
        sub: {
          sts: 'Deployment, random pod names',
          p0: 'new name and empty disk on restart',
          p1: 'peers point at a name that no longer exists',
          p2: 'starts in parallel, no leader yet',
        },
        note: 'Pods lose their names and disks on restart, so replicas cannot find their peers or their data.',
      },
    },
    breaks: {
      toggleLabel: 'Run events-olap as a Deployment',
      whatBreaks:
        'After a restart a ClickHouse replica comes up with a new name and an empty volume. Its peers still point at the old name, so replication stalls and queries return partial data.',
      mechanism:
        'A Deployment generates fresh random pod names and has no volumeClaimTemplates. The identity and data the cluster protocol depends on change on every reschedule.',
    },
    check: {
      prompt:
        'events-olap-1 in a StatefulSet is rescheduled to another node. What does it come back with?',
      options: [
        {
          id: 'a',
          text: 'A new random name and a fresh empty volume.',
          explanation:
            'That is Deployment behavior. A StatefulSet keeps ordinal names and per-pod claims.',
        },
        {
          id: 'b',
          text: 'The same name events-olap-1, the same DNS name, and its own PVC reattached.',
          explanation:
            'Correct. The PVC is named after the pod ordinal, so the new pod binds the same claim and finds its old data.',
        },
        {
          id: 'c',
          text: 'The same name, but a new empty PVC.',
          explanation:
            'The claim from volumeClaimTemplates outlives the pod. The StatefulSet reuses it instead of creating a new one.',
        },
        {
          id: 'd',
          text: 'The next free ordinal, events-olap-3.',
          explanation:
            'Ordinals are fixed per replica slot. The replacement for slot 1 is always events-olap-1.',
        },
      ],
      correctId: 'b',
      hints: {
        l1: 'Think about what the other replicas and the disk use to recognize this member.',
        l2: 'A StatefulSet ties a name, a DNS entry, and a PVC to each ordinal slot. The pod can move, but the slot and its claim stay.',
        l3: {
          text: 'It returns as events-olap-1 with the same DNS name and its original PVC.',
          command: 'kubectl --context=prod get pvc',
          why: 'The PVC list shows claims named per ordinal, still Bound, so the rescheduled pod reattaches the same disk.',
        },
      },
    },
    links: { drills: ['blast.pvc-delete'], missions: [] },
  },
  {
    id: 'k8s.pvc-reclaim',
    pillar: 'k8s',
    title: 'PVCs and reclaimPolicy: Retain vs Delete',
    mentalModel:
      'A pod asks for disk with a PersistentVolumeClaim. The StorageClass then creates a PersistentVolume, backed by a real cloud disk, and binds it to the claim. The claim is the request. The volume is the disk. The reclaimPolicy on the volume decides what happens to that disk when the claim is deleted. Delete removes the cloud disk too, and the data is gone. Retain keeps the disk in a Released state, so an operator can inspect it or bind it again by hand. Deleting a PVC looks like tidying up a Kubernetes object. With Delete it destroys the disk.',
    diagram: {
      steps: [
        { id: 'pod', label: 'events-olap-0', sub: 'mounts /var/lib/clickhouse' },
        { id: 'pvc', label: 'PVC', sub: 'data-events-olap-0, Bound' },
        { id: 'pv', label: 'PersistentVolume', sub: 'reclaimPolicy: Delete' },
        { id: 'disk', label: 'Cloud disk', sub: '200 Gi of event data' },
      ],
      links: ['mounts', 'bound to', 'backed by'],
      broken: {
        down: ['pv', 'disk'],
        cut: [1, 2],
        sub: { pvc: 'deleted', pod: 'restarts on a new empty volume' },
        note: 'With reclaimPolicy Delete, removing the claim also destroys the disk and its data.',
      },
    },
    breaks: {
      toggleLabel: 'Delete the PVC while reclaimPolicy is Delete',
      whatBreaks:
        'The pod comes back on a brand-new empty volume. Months of events-olap data are gone, and no Released volume is left to recover from.',
      mechanism:
        'Deleting a bound PVC releases its PersistentVolume. The Delete reclaim policy tells the provisioner to delete the backing cloud disk as soon as that happens.',
    },
    check: {
      prompt:
        'You must delete and recreate a PVC to change its spec, and you need to keep the data. The volume has reclaimPolicy Delete. What do you do first?',
      options: [
        {
          id: 'a',
          text: 'Delete the pod first, because the disk survives as long as the pod is gone before the claim.',
          explanation:
            'The order of pod and claim does not matter. The reclaim policy acts when the claim goes, and Delete still removes the disk.',
        },
        {
          id: 'b',
          text: 'Scale the StatefulSet to 0, so no pod is using the disk when you delete the claim.',
          explanation:
            'An unused disk is still deleted under the Delete policy. Scaling down only stops writes during the change.',
        },
        {
          id: 'c',
          text: 'Patch the PersistentVolume to reclaimPolicy Retain, so deleting the claim leaves the disk Released and reusable.',
          explanation:
            'Correct. Retain stops the provisioner from deleting the disk. You can then bind a new claim to the same volume.',
        },
        {
          id: 'd',
          text: 'Save the output of kubectl get pvc as a backup.',
          explanation: 'That saves a description of the claim, not the data on the disk.',
        },
      ],
      correctId: 'c',
      hints: {
        l1: 'Find the setting that decides what happens to the disk when its claim disappears.',
        l2: 'The reclaim policy is read at the moment the claim is deleted. Change it before that moment and the disk survives.',
        l3: {
          text: 'Patch the PersistentVolume to reclaimPolicy Retain, then delete and recreate the claim.',
          why: 'Retain leaves the cloud disk in place as a Released volume, so the data survives the claim being deleted.',
        },
      },
    },
    links: {
      drills: ['blast.pvc-delete', 'blast.retain-pv-orphan'],
      missions: ['m4-storage-bill'],
    },
  },
  {
    id: 'k8s.pdb',
    pillar: 'k8s',
    title: 'PodDisruptionBudgets and node drains',
    mentalModel:
      'Pods go away for two kinds of reasons. Involuntary ones, like a node crash, nobody can stop. Voluntary ones, like kubectl drain before a node upgrade, go through the eviction API, and that API checks PodDisruptionBudgets. A PDB says how many pods of a workload must stay up, for example minAvailable 2 for three pulse-web replicas. The drain evicts one pod, waits for its replacement to be Ready on another node, then continues. If minAvailable equals the replica count, no eviction is ever allowed, so the drain hangs and the upgrade stalls. A useful PDB always leaves room to move.',
    diagram: {
      steps: [
        { id: 'drain', label: 'kubectl drain', sub: 'node-a before upgrade' },
        { id: 'evict', label: 'Eviction API', sub: 'checks the PDB' },
        { id: 'pdb', label: 'pulse-web PDB', sub: 'minAvailable 2 of 3, allowed 1' },
        { id: 'pod', label: 'pulse-web Pod', sub: 'evicted from node-a' },
        { id: 'new', label: 'Replacement Pod', sub: 'Ready on node-b' },
      ],
      links: ['evict request', 'budget lookup', 'allowed', 'rescheduled'],
      broken: {
        cut: [2, 3],
        sub: {
          drain: 'retries forever, node never empties',
          pdb: 'minAvailable 3 of 3, allowed 0',
        },
        note: 'No disruption is allowed, so every eviction is refused and the drain never finishes.',
      },
    },
    breaks: {
      toggleLabel: 'Set minAvailable equal to the replica count',
      whatBreaks:
        'kubectl drain keeps printing that it cannot evict the pod because it would violate the disruption budget. The node stays cordoned and the upgrade window runs out.',
      mechanism:
        'The eviction API refuses any eviction that would drop healthy pods below minAvailable. With minAvailable equal to replicas, allowed disruptions is always 0.',
    },
    check: {
      prompt:
        'pulse-web has 3 replicas on 3 nodes and a PDB with maxUnavailable 1. You start draining two of those nodes at the same time. What happens?',
      options: [
        {
          id: 'a',
          text: 'One eviction succeeds. The other waits until the first replacement pod is Ready, then proceeds.',
          explanation:
            'Correct. The budget is shared by the workload, not by the drain. Only one pod may be down at a time, so the second drain waits.',
        },
        {
          id: 'b',
          text: 'Both pods are evicted at once, because each drain is independent.',
          explanation:
            'Both drains ask the same eviction API, which checks the same budget. The second request sees 0 allowed disruptions.',
        },
        {
          id: 'c',
          text: 'Both drains fail immediately with an error.',
          explanation:
            'There is room for one disruption, so the first eviction is allowed. The second is retried, not failed.',
        },
        {
          id: 'd',
          text: 'The PDB is ignored, because PDBs only apply to node crashes.',
          explanation:
            'It is the reverse. Crashes are involuntary and ignore PDBs. Drains are voluntary and go through the eviction API that checks them.',
        },
      ],
      correctId: 'a',
      hints: {
        l1: 'Ask whether the two drains have separate budgets or share one.',
        l2: 'Every voluntary eviction goes through the same API, which counts healthy pods against the workload PDB before allowing it.',
        l3: {
          text: 'The first eviction proceeds and the second waits until a replacement is Ready.',
          command: 'kubectl --context=prod get pdb',
          why: 'The ALLOWED DISRUPTIONS column shows how many evictions the budget permits right now. It drops to 0 while one pod is down.',
        },
      },
    },
    links: { drills: ['blast.pdb-drain'], missions: [] },
  },
];
