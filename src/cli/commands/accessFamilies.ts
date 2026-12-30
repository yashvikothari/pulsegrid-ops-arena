import { HOSTS } from '../../data/network';
import type { CommandFamily } from '../types';
import { psqlCommand, tshCommand } from './access';

export const accessCommands: CommandFamily[] = [
  {
    name: 'tsh',
    summary: 'Teleport: short-lived certificates for servers and databases',
    usage: [
      `tsh login --proxy=${HOSTS.teleport}`,
      'tsh db ls',
      'tsh proxy db --tunnel --port 15432 pg-dev',
      'tsh ssh obs-vm-01 -- sudo ufw status',
    ],
    run: tshCommand,
  },
  {
    name: 'psql',
    summary: 'Postgres through PgBouncer and Stunnel (needs tsh login)',
    usage: [
      'psql -c "SELECT relname, n_live_tup, n_dead_tup FROM pg_stat_user_tables ORDER BY n_dead_tup DESC"',
      'psql -c "SHOW POOLS"',
    ],
    run: psqlCommand,
  },
];
