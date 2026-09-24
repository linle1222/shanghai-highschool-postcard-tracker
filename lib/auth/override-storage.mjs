// Used only with the coordinator journal's connection and transaction.
import {hash} from '../operations/plan.mjs';
export function migrateOverrides(db){
  if(db.prepare('SELECT pending FROM operation_control WHERE id=1').get()?.pending)throw Error('Recover pending B2 operation before schema upgrade');
  db.exec(`ALTER TABLE operation_schema_migrations RENAME TO operation_schema_migrations_v1;
    CREATE TABLE operation_schema_migrations(version INTEGER PRIMARY KEY CHECK(version IN (1,2))) STRICT;
    INSERT INTO operation_schema_migrations SELECT version FROM operation_schema_migrations_v1;
    INSERT INTO operation_schema_migrations VALUES(2);
    DROP TABLE operation_schema_migrations_v1;
    CREATE TABLE override_records(id TEXT PRIMARY KEY, operation_id TEXT NOT NULL REFERENCES operation_audit(id), account_id TEXT NOT NULL REFERENCES accounts(id), cycle TEXT NOT NULL, document TEXT NOT NULL) STRICT;
    CREATE TABLE override_current(target_key TEXT PRIMARY KEY, override_id TEXT NOT NULL REFERENCES override_records(id), revision INTEGER NOT NULL CHECK(revision>0), document TEXT NOT NULL) STRICT;
    CREATE TABLE override_history(id TEXT PRIMARY KEY, operation_id TEXT NOT NULL REFERENCES operation_audit(id), document TEXT NOT NULL) STRICT;
    CREATE TABLE display_control(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, checked_head TEXT) STRICT;
    INSERT INTO display_control VALUES(1,0,(SELECT head FROM operation_control WHERE id=1));
    CREATE TABLE operation_display_changes(operation_id TEXT PRIMARY KEY REFERENCES operation_audit(id), before_hash TEXT NOT NULL, payload_hash TEXT NOT NULL, payload TEXT NOT NULL) STRICT;
    CREATE TRIGGER override_records_immutable BEFORE UPDATE ON override_records BEGIN SELECT RAISE(ABORT,'Immutable override declaration'); END;
    CREATE TRIGGER override_records_no_delete BEFORE DELETE ON override_records BEGIN SELECT RAISE(ABORT,'Override history retained'); END;
    CREATE TRIGGER override_history_immutable BEFORE UPDATE ON override_history BEGIN SELECT RAISE(ABORT,'Immutable override history'); END;
    CREATE TRIGGER override_history_no_delete BEFORE DELETE ON override_history BEGIN SELECT RAISE(ABORT,'Override history retained'); END;
    CREATE TRIGGER override_heads_no_delete BEFORE DELETE ON override_current BEGIN SELECT RAISE(ABORT,'Override tombstone retained'); END;
    CREATE TRIGGER display_plan_immutable BEFORE UPDATE ON operation_display_changes BEGIN SELECT RAISE(ABORT,'Immutable prepared display plan'); END;
    CREATE TRIGGER display_plan_no_delete BEFORE DELETE ON operation_display_changes BEGIN SELECT RAISE(ABORT,'Prepared evidence retained'); END;`);
}
export const readOverrides=db=>db.prepare('SELECT document FROM override_current ORDER BY target_key').all().map(r=>JSON.parse(r.document));
export function saveDisplayPlan(db,id,plan){const payload=JSON.stringify(plan);db.prepare('INSERT INTO operation_display_changes VALUES(?,?,?,?)').run(id,hash(readOverrides(db)),hash(payload),payload);}
export function finishDisplay(db,op,cancel){
  const saved=db.prepare('SELECT * FROM operation_display_changes WHERE operation_id=?').get(op.id);if(!saved||hash(saved.payload)!==saved.payload_hash)throw Error('Display commit evidence missing/corrupt');
  if(hash(readOverrides(db))!==saved.before_hash)throw Error('Display base changed');
  const plan=JSON.parse(saved.payload);
  if(!cancel){
    for(const r of plan.records)db.prepare('INSERT INTO override_records VALUES(?,?,?,?,?)').run(r.id,op.id,r.account,r.cycle,JSON.stringify(r));
    for(const r of plan.rows)db.prepare('INSERT INTO override_current VALUES(?,?,?,?) ON CONFLICT(target_key) DO UPDATE SET override_id=excluded.override_id,revision=excluded.revision,document=excluded.document').run(r.key,r.overrideId,r.revision,JSON.stringify(r));
    for(const h of plan.history)db.prepare('INSERT INTO override_history VALUES(?,?,?)').run(h.id,op.id,JSON.stringify(h));
  }
  db.prepare('UPDATE display_control SET revision=revision+?,checked_head=? WHERE id=1').run(!cancel&&hash(plan.rows)!==saved.before_hash?1:0,cancel?op.before_hash:op.after_hash);
}
