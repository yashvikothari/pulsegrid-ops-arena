import type { ConceptDef } from '../../types/content';

export const obsConcepts: ConceptDef[] = [
  {
    id: 'obs.push-vs-scrape',
    pillar: 'obs',
    title: 'OTLP push vs Prometheus scrape',
    mentalModel:
      'Telemetry can move in two directions. With scrape, Prometheus owns the schedule: every interval it calls each target over HTTP at /metrics and stores what it reads. It needs a network path to every target and a list of them, and a failed scrape is itself a signal, recorded as up = 0. With push, the app sends data out. The pulse-api OTel SDK pushes traces, metrics, and logs over OTLP to the OTel Collector on the Obs-VM. The Collector batches and samples, then forwards traces to Tempo, metrics to Prometheus by remote-write, and logs to Loki. Push works when inbound paths are blocked, but silence is harder to notice.',
    diagram: {
      steps: [
        { id: 'sdk', label: 'pulse-api OTel SDK', sub: 'traces, metrics, logs' },
        { id: 'collector', label: 'OTel Collector', sub: 'Obs-VM, batch + sample' },
        { id: 'backends', label: 'Tempo / Prometheus / Loki', sub: 'store by signal' },
        { id: 'grafana', label: 'Grafana', sub: 'query' },
      ],
      links: ['OTLP push', 'export', 'query'],
      broken: {
        down: ['collector'],
        cut: [0],
        sub: { sdk: 'export failed, buffer dropping' },
        note: 'In push, a dead Collector means apps drop data and dashboards go quiet instead of red.',
      },
    },
    breaks: {
      toggleLabel: 'Stop the OTel Collector',
      whatBreaks:
        'Traces and logs from pulse-api stop arriving. Grafana panels go flat or empty. No scrape target turns red because nothing was scraped.',
      mechanism:
        'With push, the sender detects the failure, not the backend. The SDK retries, fills its buffer, and drops data while the backends see silence.',
    },
    check: {
      prompt:
        'A pulse-api pod hangs. With Prometheus scrape you get an alert within a minute. With OTLP push only, nothing fires. Why the difference?',
      options: [
        {
          id: 'a',
          text: 'OTLP is slower than HTTP, so its alerts arrive later.',
          explanation:
            'OTLP runs over gRPC or HTTP and is not slow. The gap is about who notices missing data.',
        },
        {
          id: 'b',
          text: 'Push data skips Prometheus entirely.',
          explanation:
            'Metrics pushed through the Collector reach Prometheus by remote-write. They can alert just like scraped data.',
        },
        {
          id: 'c',
          text: 'A scrape that fails records up = 0, a signal. A push that stops just leaves silence unless you alert on missing data.',
          explanation:
            'Correct. The puller knows it expected data. In push, absence must be detected on purpose, for example with an absent() style rule.',
        },
        {
          id: 'd',
          text: 'The Collector discards metrics from hung pods.',
          explanation:
            'A hung pod sends nothing, so there is nothing for the Collector to discard. The issue is missing data, not dropped data.',
        },
      ],
      correctId: 'c',
      hints: {
        l1: 'Ask which side knows that data was expected.',
        l2: 'In scrape, Prometheus initiates every request and records failures. In push, the receiver only knows what arrives.',
        l3: {
          text: 'Check the Collector container first when OTLP data goes quiet, and add an alert on missing series.',
          command: 'docker ps',
          why: 'On the Obs-VM, a missing or restarting otel-collector container explains silence on every OTLP signal at once.',
        },
      },
    },
    links: { drills: ['tracer.otlp-pipeline'], missions: [] },
  },
  {
    id: 'obs.cardinality-retention',
    pillar: 'obs',
    title: 'Label cardinality and TSDB retention caps',
    mentalModel:
      'Prometheus stores one time series per unique set of label values. A label like route with 20 values is cheap. A label like user_id or full URL path creates a new series for every value, so series count and disk use jump. The TSDB deletes old blocks under two caps, and whichever is hit first wins. PulseGrid sets a time cap of 30 days and a size cap of 10 GB. In normal load 30 days fits under 10 GB. After a cardinality explosion, the disk hits 10 GB first, and Prometheus deletes old blocks early. You may keep only 4 days, and nobody changed the 30 d setting.',
    diagram: {
      steps: [
        { id: 'app', label: 'pulse-api metrics', sub: 'labels: route, status' },
        { id: 'tsdb', label: 'Prometheus TSDB', sub: '40k series' },
        { id: 'caps', label: 'Retention caps', sub: 'time 30 d, size 10 GB' },
        { id: 'history', label: 'Queryable history', sub: '30 days' },
      ],
      links: ['series', 'checked against', 'keeps'],
      broken: {
        sub: {
          app: 'labels: route, status, user_id',
          tsdb: '2M series',
          caps: 'size cap hit first',
          history: 'about 4 days',
        },
        note: 'More series fill 10 GB sooner, so the size cap deletes data well before 30 days.',
      },
    },
    breaks: {
      toggleLabel: 'Add a user_id label to request metrics',
      whatBreaks:
        'TSDB size climbs, Obs-VM memory rises, and Grafana panels older than a few days go blank. The retention flag still reads 30 d.',
      mechanism:
        'Each user_id value is a new series. Disk fills faster, and the 10 GB size cap triggers block deletion long before the 30 day time cap.',
    },
    check: {
      prompt:
        'Prometheus runs with a 30 d time cap and a 10 GB size cap. After a deploy, dashboards only show 5 days of history. What happened?',
      options: [
        {
          id: 'a',
          text: 'A new high-cardinality label grew the series count, so the size cap is now reached before 30 days.',
          explanation:
            'Correct. Both caps apply and the first one reached wins. More series means 10 GB arrives sooner.',
        },
        {
          id: 'b',
          text: 'The deploy reset the time cap to 5 days.',
          explanation:
            'The flag is unchanged at 30 d. Effective retention can be shorter than the time cap without anyone editing it.',
        },
        {
          id: 'c',
          text: 'Grafana caches only 5 days of data.',
          explanation:
            'Grafana queries Prometheus and stores no series. If data were in the TSDB, the panel would show it.',
        },
        {
          id: 'd',
          text: 'Raise the size cap to 100 GB and the problem is solved.',
          explanation:
            'That buys time but the series count keeps growing, along with memory. The label is the cause, so drop or bound it.',
        },
      ],
      correctId: 'a',
      hints: {
        l1: 'There are two retention limits. Check which one is being hit.',
        l2: 'Disk use scales with series count. Series count is the product of label value counts. An unbounded label multiplies it.',
        l3: {
          text: 'Inspect the Prometheus retention flags and TSDB size, then remove the unbounded label from the metric.',
          command: 'docker inspect prometheus',
          why: 'The flags show both caps. Once the label is gone, series count falls and the size cap stops cutting history short.',
        },
      },
    },
    links: {
      drills: [
        'blast.cardinality-retention',
        'cmd.tsdb-status',
        'tracer.prometheus-ingest',
        'blast.tsdb-size-cap',
      ],
      missions: ['m6-missing-slo'],
    },
  },
  {
    id: 'obs.tail-sampling',
    pillar: 'obs',
    title: 'Tail-sampling and the sampling_baseline rule',
    mentalModel:
      'Storing every trace costs too much, so the OTel Collector samples. Head sampling decides at the start of a request, before anyone knows whether it will fail. Tail sampling waits until the whole trace has arrived, then decides. PulseGrid keeps every error trace, every slow trace, and a small share of normal ones. That makes Tempo useful for debugging, but the stored traces are now biased: errors look far more common than they are. A sampling_baseline recording rule in Prometheus records the keep ratio for normal traces. Divide stored counts by that ratio to estimate real traffic. Use Prometheus metrics, not trace counts, for SLO math.',
    diagram: {
      steps: [
        { id: 'spans', label: 'Spans', sub: 'all requests' },
        { id: 'tail', label: 'Tail sampler', sub: 'keep errors, slow, 5% rest' },
        { id: 'tempo', label: 'Tempo', sub: 'biased sample' },
        { id: 'baseline', label: 'sampling_baseline', sub: 'keep ratio 0.05' },
      ],
      links: ['full trace', 'kept traces', 'scale back by'],
      broken: {
        cut: [2],
        sub: {
          baseline: 'rule missing',
          tempo: 'errors look like 40% of traffic',
        },
        note: 'Without the keep ratio, counts from sampled traces cannot be scaled back to real traffic.',
      },
    },
    breaks: {
      toggleLabel: 'Count requests from Tempo without the baseline',
      whatBreaks:
        'A dashboard built on trace counts shows a huge error share and low total traffic. On-call chases a fake error spike.',
      mechanism:
        'Tail sampling keeps all errors but only 5% of normal traces. Raw trace counts overstate errors unless normal counts are divided by the keep ratio.',
    },
    check: {
      prompt:
        'Tempo holds 500 error traces and 950 normal traces for the last hour. Tail sampling keeps all errors and 5% of normal traces. Roughly what is the real error share?',
      options: [
        {
          id: 'a',
          text: 'About 34%, because 500 of 1450 stored traces are errors.',
          explanation:
            'This treats a biased sample as if it were all traffic. Normal traces were thinned to 5%, errors were not.',
        },
        {
          id: 'b',
          text: 'About 5%, the sampling rate.',
          explanation:
            'The keep ratio describes the sampler, not the traffic. It is the scale factor, not the answer.',
        },
        {
          id: 'c',
          text: 'It cannot be estimated from sampled data.',
          explanation:
            'It can, because the keep ratio is known. That is exactly what the sampling_baseline rule records.',
        },
        {
          id: 'd',
          text: 'About 2.6%: normal traffic is 950 / 0.05 = 19000, so 500 / 19500.',
          explanation:
            'Correct. Dividing the sampled normal count by its keep ratio restores the real total before computing the share.',
        },
      ],
      correctId: 'd',
      hints: {
        l1: 'Check whether errors and normal traces were kept at the same rate.',
        l2: 'Tail sampling applies different keep ratios per class. To estimate real counts, divide each class by its own keep ratio.',
        l3: {
          text: 'Scale normal traces by 1 / 0.05 to get 19000, add 500 errors, and divide: 500 / 19500 is about 2.6%.',
          why: 'Errors were kept at ratio 1, normal traces at 0.05. Scaling each class back gives an unbiased estimate of real traffic.',
        },
      },
    },
    links: { drills: ['tracer.otlp-pipeline'], missions: ['m6-missing-slo'] },
  },
  {
    id: 'obs.slo-burn',
    pillar: 'obs',
    title: 'SLO, error budget, and burn rate',
    mentalModel:
      'An SLO of 99.9% says 0.1% of requests may fail over the window. That 0.1% is the error budget. Over 30 days it equals about 43 minutes of full outage, or a longer stretch of partial errors. Burn rate tells how fast you spend it: burn rate = error rate / (1 − SLO). At 0.1% errors the burn rate is 1, and the budget lasts exactly 30 days. At 1.44% errors the burn rate is 14.4, and the budget is gone in 30 / 14.4, about 2 days. That is why PulseGrid pages on a 14.4× fast burn. It pages on drain speed, not on single spikes.',
    diagram: {
      steps: [
        { id: 'errors', label: 'Error rate', sub: '0.1%' },
        { id: 'burn', label: 'Burn rate', sub: '0.1% / 0.1% = 1×' },
        { id: 'budget', label: 'Error budget', sub: 'lasts 30 days' },
        { id: 'alert', label: 'Fast-burn alert', sub: 'quiet below 14.4×' },
      ],
      links: ['÷ (1 − 0.999)', 'drains', 'checked by'],
      broken: {
        down: ['budget'],
        sub: {
          errors: '1.44%',
          burn: '1.44% / 0.1% = 14.4×',
          budget: 'gone in about 2 days',
          alert: 'paging',
        },
        note: 'At 14.4× the whole 30 day budget is spent in about 2 days, so the fast-burn alert fires.',
      },
    },
    breaks: {
      toggleLabel: 'Raise the error rate to 1.44%',
      whatBreaks:
        'The error budget panel drops fast and the burn rate line crosses the 14.4× threshold. On-call gets paged.',
      mechanism:
        'Burn rate is error rate divided by the allowed error rate of 0.1%. At 14.4× the 30 day budget lasts 30 / 14.4, about 2.1 days.',
    },
    check: {
      prompt:
        'pulse-api has an SLO of 99.9% over 30 days. The current error rate is 0.5%. If it holds, how long until the budget is gone?',
      options: [
        {
          id: 'a',
          text: 'About 2 days, so it should page now.',
          explanation:
            'Two days is the 14.4× case. Here the burn rate is 0.5% / 0.1% = 5, which is slower.',
        },
        {
          id: 'b',
          text: 'About 6 days: burn rate is 5, and 30 / 5 = 6.',
          explanation:
            'Correct. Burn rate is 0.5% / (1 − 0.999) = 5, so a 30 day budget lasts 6 days at this pace.',
        },
        {
          id: 'c',
          text: 'Never: 0.5% is below 1%.',
          explanation:
            'The allowed error rate is 0.1%, not 1%. Anything above 0.1% burns faster than the budget refills.',
        },
        {
          id: 'd',
          text: 'About 150 days, because 0.5% is small.',
          explanation:
            'This inverts the ratio. A higher error rate shortens the time, it never stretches it past the 30 day window.',
        },
      ],
      correctId: 'b',
      hints: {
        l1: 'Start from what error rate the SLO allows.',
        l2: 'Allowed error rate is 1 − SLO = 0.1%. Burn rate is observed error rate divided by that. Days left = 30 / burn rate.',
        l3: {
          text: 'Compute 0.5% / 0.1% = 5, then 30 / 5 = 6 days.',
          why: 'Burn rate 1 spends the budget in exactly the window. Burn rate 5 spends it five times faster.',
        },
      },
    },
    links: { drills: [], missions: ['m6-missing-slo'] },
  },
];
