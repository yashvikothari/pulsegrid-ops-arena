import type { ConceptDef } from '../../types/content';

export const gitopsConcepts: ConceptDef[] = [
  {
    id: 'gitops.imperative-vs-declarative',
    pillar: 'gitops',
    title: 'Imperative kubectl vs declarative ArgoCD reconciliation',
    mentalModel:
      'There are two ways to change a cluster. Imperative: you run kubectl scale or kubectl edit, and the cluster changes right away, but git does not know. Declarative: you change apps/<service>/<env>/values.yaml in pulsegrid/gitops, and ArgoCD makes the cluster match git. ArgoCD runs a loop: read desired state from git, read live state from the cluster, compare, then apply the difference. With auto-sync on, it applies new commits by itself. With selfHeal on, it also reverts any live change that git does not contain. So a manual kubectl fix on pulse-api-prod lasts only until the next loop. The durable fix is a git commit.',
    diagram: {
      steps: [
        { id: 'git', label: 'Git', sub: 'values.yaml replicas: 4' },
        { id: 'argocd', label: 'ArgoCD', sub: 'compare desired vs live' },
        { id: 'cluster', label: 'Cluster', sub: 'pulse-api replicas: 4' },
      ],
      links: ['desired state', 'apply diff'],
      broken: {
        sub: {
          argocd: 'OutOfSync, selfHeal reverts',
          cluster: 'kubectl scale to 8, back to 4',
        },
        note: 'A kubectl change that git does not contain is drift. selfHeal reverts it on the next loop.',
      },
    },
    breaks: {
      toggleLabel: 'Fix prod with kubectl scale instead of git',
      whatBreaks:
        'pulse-api-prod scales up for a few seconds, then drops back to the old replica count. The incident returns and the ArgoCD event log shows "selfHeal reverted drift".',
      mechanism:
        'ArgoCD treats git as the only source of truth. The live replica count differs from values.yaml, so the app is OutOfSync, and selfHeal applies the git value again.',
    },
    check: {
      prompt:
        'During an incident you run kubectl --context=prod scale to raise pulse-api replicas. Thirty seconds later the count is back to the old value. Auto-sync and selfHeal are on. What is the right next step?',
      options: [
        {
          id: 'a',
          text: 'Run the same kubectl scale command again, faster.',
          explanation:
            'The reconcile loop will undo it again. Repeating an imperative change does not change the desired state ArgoCD compares against.',
        },
        {
          id: 'b',
          text: 'Commit the new replica count to apps/pulse-api/prod/values.yaml and let ArgoCD sync it.',
          explanation:
            'Correct. Once git holds the new value, desired and live state agree, so selfHeal has nothing to revert.',
        },
        {
          id: 'c',
          text: 'Delete the ArgoCD Application so it stops interfering.',
          explanation:
            'This removes the controller that keeps prod in a known state and may prune resources. It trades one incident for a larger one.',
        },
        {
          id: 'd',
          text: 'Restart the ArgoCD pods so they forget the old value.',
          explanation:
            'ArgoCD does not remember the value in memory. It reads it from git on every loop, so a restart changes nothing.',
        },
      ],
      correctId: 'b',
      hints: {
        l1: 'Ask where ArgoCD gets the replica count it keeps putting back.',
        l2: 'ArgoCD compares live state to git on every loop. selfHeal reverts any live field that differs from git, no matter who changed it.',
        l3: {
          text: 'Check the diff, then change the value in git instead of the cluster.',
          command: 'argocd app diff pulse-api-prod',
          why: 'The diff shows the live replica count as drift from git. Committing the value makes git the new desired state, so the loop keeps it.',
        },
      },
    },
    links: {
      drills: ['blast.kubectl-edit-selfheal', 'cmd.argocd-diff'],
      missions: ['m1-selfheal-trap'],
    },
  },
  {
    id: 'gitops.ci-tag-bump',
    pillar: 'gitops',
    title: 'CI tag-bump flow',
    mentalModel:
      'CI and CD are separate jobs with a hand-off through git. CI takes a code commit, runs tests, builds a container image, and pushes it to the registry with an immutable tag such as v2.4.1. CI does not touch the cluster. Its last step is a commit to pulsegrid/gitops that changes image.tag in apps/pulse-api/<env>/values.yaml. ArgoCD sees that commit, renders the Helm chart, and rolls the new image out. This gives one audit trail: every deploy is a git commit you can read, diff, and revert. If the tag bump never lands, the image exists but nothing runs it.',
    diagram: {
      steps: [
        { id: 'code', label: 'Code commit', sub: 'pulse-api repo' },
        { id: 'ci', label: 'CI', sub: 'test, build, push image' },
        { id: 'registry', label: 'Registry', sub: 'pulse-api:v2.4.1' },
        { id: 'gitops', label: 'pulsegrid/gitops', sub: 'image.tag: v2.4.1' },
        { id: 'argocd', label: 'ArgoCD', sub: 'sync pulse-api-prod' },
      ],
      links: ['trigger', 'push', 'tag bump commit', 'detect change'],
      broken: {
        cut: [2],
        sub: { gitops: 'image.tag: v2.4.0 (unchanged)', argocd: 'Synced, old version' },
        note: 'The image was built, but the tag bump commit failed, so ArgoCD has nothing new to deploy.',
      },
    },
    breaks: {
      toggleLabel: 'Tag bump commit fails after the image push',
      whatBreaks:
        'CI shows green for the build and push. ArgoCD shows Synced and Healthy. The new feature is not live and pods still run v2.4.0.',
      mechanism:
        'ArgoCD only deploys what git says. A pushed image with no matching values.yaml change is invisible to it, so "Synced" is true but means the old tag.',
    },
    check: {
      prompt:
        'CI built and pushed pulse-api:v2.4.1. ArgoCD reports pulse-api-prod as Synced and Healthy, yet the pods run v2.4.0. Where is the fault most likely?',
      options: [
        {
          id: 'a',
          text: 'The registry is serving a stale image for the v2.4.1 tag.',
          explanation:
            'Pods would then report v2.4.1 with old code. They report v2.4.0, so the cluster was never asked to run the new tag.',
        },
        {
          id: 'b',
          text: 'ArgoCD auto-sync is off.',
          explanation:
            'With auto-sync off a new commit would show OutOfSync. Synced means live matches git, so git itself still holds v2.4.0.',
        },
        {
          id: 'c',
          text: 'The tag bump commit to apps/pulse-api/prod/values.yaml never landed.',
          explanation:
            'Correct. Synced plus the old tag means desired state in git is still v2.4.0. The hand-off from CI to git is the broken link.',
        },
        {
          id: 'd',
          text: 'Kubernetes is caching the old image on the nodes.',
          explanation:
            'Node image caches are keyed by tag. A different tag forces a different image, so caching cannot turn v2.4.1 into v2.4.0.',
        },
      ],
      correctId: 'c',
      hints: {
        l1: 'Read what "Synced" actually compares.',
        l2: 'Synced means live state equals git. If live runs v2.4.0 and is Synced, then git still says v2.4.0. CI pushing an image does not change git.',
        l3: {
          text: 'Check the gitops history for a tag bump commit to v2.4.1.',
          command: 'git log',
          why: 'If no commit changed image.tag to v2.4.1, ArgoCD had no reason to deploy it. Re-run or fix the tag bump step.',
        },
      },
    },
    links: { drills: ['cmd.argocd-diff'], missions: ['m1-selfheal-trap'] },
  },
  {
    id: 'gitops.build-vs-runtime-env',
    pillar: 'gitops',
    title: 'Build-time NEXT_PUBLIC_* vs runtime Secrets',
    mentalModel:
      'A value can enter an app at two moments. At build time, Next.js replaces every NEXT_PUBLIC_* variable with its literal value inside the JavaScript bundle. That bundle ships to every browser, so anyone can read it, and changing the value needs a new build and a new image. At runtime, the pod reads environment variables or files from a Kubernetes Secret when it starts. Those stay on the server, never reach the browser, and can change with a pod restart. So public, non-secret config such as the API URL can be NEXT_PUBLIC_. Keys and passwords must be runtime Secrets read only by server code.',
    diagram: {
      steps: [
        { id: 'build', label: 'CI build', sub: 'next build reads env' },
        { id: 'bundle', label: 'JS bundle', sub: 'NEXT_PUBLIC_API_URL inlined' },
        { id: 'cdn', label: 'CDN', sub: 'cached, public' },
        { id: 'browser', label: 'Browser', sub: 'any user can view source' },
      ],
      links: ['inline values', 'upload assets', 'download'],
      broken: {
        down: ['browser'],
        sub: {
          bundle: 'NEXT_PUBLIC_PAY_KEY=pk_FAKE_0001 inlined',
          browser: 'key visible to every visitor',
        },
        note: 'A secret with the NEXT_PUBLIC_ prefix is baked into public JavaScript and served to everyone.',
      },
    },
    breaks: {
      toggleLabel: 'Put a server key in a NEXT_PUBLIC_ variable',
      whatBreaks:
        'The key appears in the pulse-web bundle on pulsegrid.sim and in CDN caches. Rotating the Kubernetes Secret does not remove it, and old bundles keep serving it.',
      mechanism:
        'NEXT_PUBLIC_ values are copied into the bundle as text during next build. After that they are part of a public file, not a reference to a Secret.',
    },
    check: {
      prompt:
        'You change NEXT_PUBLIC_API_URL in the pulse-web Kubernetes Secret and restart the pods. The browser still calls the old URL. Why?',
      options: [
        {
          id: 'a',
          text: 'The value was inlined into the JavaScript bundle at build time, so a new build is needed.',
          explanation:
            'Correct. Next.js replaced the variable with a literal string during the build. The running bundle never reads the env again.',
        },
        {
          id: 'b',
          text: 'The pods did not restart cleanly and still hold the old env.',
          explanation:
            'A restart does load the new env into the server process. The browser code was fixed at build time, so the restart cannot reach it.',
        },
        {
          id: 'c',
          text: 'Kubernetes Secrets are only read once per cluster lifetime.',
          explanation:
            'Pods read Secret values when they start, so new pods do get new values. The problem is that the browser bundle never asks.',
        },
        {
          id: 'd',
          text: 'ArgoCD reverted the Secret change with selfHeal.',
          explanation:
            'Possible if the Secret is managed in git, but even a kept change would not alter an already-built bundle. The build-time inlining is the root cause.',
        },
      ],
      correctId: 'a',
      hints: {
        l1: 'Think about when the browser code was written, not when the pod started.',
        l2: 'next build replaces NEXT_PUBLIC_* with literal strings. The output is a static file. No runtime env lookup happens in the browser.',
        l3: {
          text: 'Change the value where CI builds pulse-web, rebuild the image, and ship it with a tag bump.',
          why: 'Only a new build produces a bundle with the new literal. Keep secrets out of NEXT_PUBLIC_ entirely and read them in server code from a runtime Secret.',
        },
      },
    },
    links: {
      drills: ['blast.next-public-env', 'tracer.secret-rotation', 'blast.secret-no-restart'],
      missions: ['m7-drift-audit'],
    },
  },
  {
    id: 'gitops.rolling-vs-bluegreen',
    pillar: 'gitops',
    title: 'RollingUpdate vs Argo Rollouts Blue-Green',
    mentalModel:
      'A RollingUpdate Deployment replaces pods a few at a time. Old and new versions serve users together during the rollout, and a bad version reaches real traffic before you can judge it. Blue-Green keeps two full sets. The active Service points at blue, the current version. Argo Rollouts starts green, the new version, behind a preview Service so you can test it with no user traffic. Prod pulse-api has autoPromotionEnabled: false, so the Rollout pauses with BlueGreenPause until someone runs promote. Promote flips the active Service selector to green in one step. Abort keeps blue live. A Rollout that looks stuck is often just waiting for promote.',
    diagram: {
      steps: [
        { id: 'users', label: 'Users', sub: 'api.pulsegrid.sim' },
        { id: 'active', label: 'Active Service', sub: 'selector: blue' },
        { id: 'blue', label: 'Blue pods', sub: 'v2.4.0, live' },
        { id: 'preview', label: 'Preview Service', sub: 'green v2.4.1, tests only' },
      ],
      links: ['traffic', 'selector', null],
      broken: {
        sub: {
          preview: 'green Healthy, waiting',
          active: 'still blue, BlueGreenPause',
        },
        note: 'autoPromotionEnabled: false means green waits behind preview until someone runs promote.',
      },
    },
    breaks: {
      toggleLabel: 'Ship to prod and wait for it to go live by itself',
      whatBreaks:
        'The pulse-api Rollout shows Paused with BlueGreenPause. ArgoCD shows the app as Suspended. Users still get v2.4.0 and the release looks stuck.',
      mechanism:
        'With manual promotion the controller never moves the active selector on its own. It needs an explicit promote after the preview checks pass.',
    },
    check: {
      prompt:
        'The prod pulse-api Rollout has a Healthy green ReplicaSet, the status is Paused (BlueGreenPause), and users still see v2.4.0. What explains this and what do you do?',
      options: [
        {
          id: 'a',
          text: 'Green is crashing. Roll back with kubectl rollout undo.',
          explanation:
            'Green is Healthy, so nothing is crashing. Undo would throw away a good release that is only waiting.',
        },
        {
          id: 'b',
          text: 'The cluster has too little capacity for both sets. Scale blue down.',
          explanation:
            'If capacity were short, green pods would be Pending, not Healthy. Scaling blue down would cut live traffic.',
        },
        {
          id: 'c',
          text: 'ArgoCD sync failed. Run argocd app sync again.',
          explanation:
            'The sync already created green. A pause is a Rollout state, and another sync will not promote it.',
        },
        {
          id: 'd',
          text: 'Auto-promotion is off. Verify green through the preview Service, then promote.',
          explanation:
            'Correct. BlueGreenPause is the planned gate. Promote flips the active Service selector to green in one step.',
        },
      ],
      correctId: 'd',
      hints: {
        l1: 'Look at the Rollout spec, not the pods.',
        l2: 'In Blue-Green, the active Service selector decides who gets traffic. With autoPromotionEnabled: false, only a promote moves it.',
        l3: {
          text: 'Inspect the Rollout, check the preview, then promote pulse-api in prod.',
          command: 'kubectl argo rollouts get rollout pulse-api --context=prod',
          why: 'The output shows the pause reason and both ReplicaSets. After preview checks pass, kubectl argo rollouts promote pulse-api --context=prod switches traffic.',
        },
      },
    },
    links: { drills: ['cmd.rollout-stuck'], missions: ['m1-selfheal-trap'] },
  },
  {
    id: 'gitops.pat-blast-radius',
    pillar: 'gitops',
    title: 'Personal access token blast radius',
    mentalModel:
      'In GitOps, write access to the gitops repo is write access to prod, because ArgoCD deploys whatever lands there. A personal access token acts as the person who made it, with every repo and scope they chose, and it often lives for months. If one leaks from a CI log, whoever holds it can commit to pulsegrid/gitops, change an image tag, and ArgoCD will roll it out. That reach is the blast radius. Shrink it two ways: scope and time. Use a deploy credential scoped to one repo with only the rights CI needs, and make it short-lived so a leak expires on its own.',
    diagram: {
      steps: [
        { id: 'pat', label: 'PAT', sub: 'pat_FAKE_0001, all repos' },
        { id: 'ci', label: 'CI job', sub: 'uses token for tag bump' },
        { id: 'gitops', label: 'pulsegrid/gitops', sub: 'write access' },
        { id: 'argocd', label: 'ArgoCD', sub: 'auto-sync' },
        { id: 'prod', label: 'Prod', sub: 'runs what git says' },
      ],
      links: ['auth', 'commit', 'detect', 'deploy'],
      broken: {
        down: ['prod'],
        sub: {
          ci: 'token printed in build log',
          gitops: 'attacker commits image.tag',
          prod: 'unknown image deployed',
        },
        note: 'A leaked broad token reaches prod through the same path as a normal deploy.',
      },
    },
    breaks: {
      toggleLabel: 'Leak a long-lived, all-repo PAT in a CI log',
      whatBreaks:
        'An unknown commit changes image.tag in apps/pulse-api/prod/values.yaml. ArgoCD syncs it within minutes. The same token can also read or change every other repo the owner can reach.',
      mechanism:
        'ArgoCD trusts git, and git trusts the token. A token with wide scope and a long life turns one leak into write access everywhere for months.',
    },
    check: {
      prompt:
        'A PAT used by CI for tag bumps shows up in a public build log. Which change limits the damage from the next leak the most?',
      options: [
        {
          id: 'a',
          text: 'Turn off ArgoCD auto-sync for prod so bad commits wait.',
          explanation:
            'This slows every deploy and the token still reaches every other repo. It treats one symptom, not the credential.',
        },
        {
          id: 'b',
          text: 'Replace it with a short-lived deploy credential scoped to pulsegrid/gitops only.',
          explanation:
            'Correct. Repo scope limits what a leak can touch, and a short life limits how long it works. Both shrink the blast radius.',
        },
        {
          id: 'c',
          text: 'Mask the token in CI logs.',
          explanation:
            'Masking is good hygiene but logs are only one leak path. The token keeps its full scope and long life.',
        },
        {
          id: 'd',
          text: 'Rotate the same PAT every year.',
          explanation:
            'A year is a long window. The new token has the same wide scope, so a leak still reaches every repo.',
        },
      ],
      correctId: 'b',
      hints: {
        l1: 'Ask two questions about the token: what can it reach, and for how long?',
        l2: 'Blast radius is scope multiplied by lifetime. A PAT inherits the user scope and usually lives long. In GitOps, gitops write equals prod deploy.',
        l3: {
          text: 'Revoke the leaked token, then switch CI to a short-lived credential scoped to pulsegrid/gitops with write rights only.',
          why: 'Revoking stops the current leak. Narrow scope and short life mean the next leak can only touch one repo for a short time.',
        },
      },
    },
    links: { drills: ['blast.pat-leak'], missions: [] },
  },
];
