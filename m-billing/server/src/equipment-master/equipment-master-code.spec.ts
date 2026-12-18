import {
  EquipmentCodeConflict,
  allocateEquipmentCode,
  equipmentMnemonic,
  normalizeEquipmentCode,
  planEquipmentMasterCodes,
  resolveEquipmentMasterCode,
} from './equipment-master-code';

describe('equipmentMnemonic', () => {
  it('builds a short code from the name', () => {
    expect(equipmentMnemonic('Air Conditioner Unit')).toBe('ACU');
    expect(equipmentMnemonic('Ground Power Unit')).toBe('GPU');
    expect(equipmentMnemonic('Lower Deck Loader')).toBe('LDL');
    expect(equipmentMnemonic('Electrical Baggage Loader')).toBe('EBL');
    expect(equipmentMnemonic('Baggage Freight Loader')).toBe('BFL');
    expect(equipmentMnemonic('Passenger Coach')).toBe('PC');
    expect(equipmentMnemonic('Electric Tug')).toBe('ET');
    expect(equipmentMnemonic('Blue collar')).toBe('BC');
    expect(equipmentMnemonic('Load Control')).toBe('LC');
  });

  it('keeps a short single name and shortens a long one', () => {
    expect(equipmentMnemonic('EV')).toBe('EV');
    expect(equipmentMnemonic('LD3')).toBe('LD3');
    expect(equipmentMnemonic('LD11')).toBe('LD11');
    expect(equipmentMnemonic('Ambulift')).toBe('AMB');
    expect(equipmentMnemonic('Towing')).toBe('TOW');
  });

  it('keeps a narrow, wide, long, or short qualifier', () => {
    expect(equipmentMnemonic('Air Conditioner Unit (NB)')).toBe('ACU-NB');
    expect(equipmentMnemonic('Air Start Unit-Wide Body')).toBe('ASU-WB');
    expect(equipmentMnemonic('Push Back-Narrow Body')).toBe('PB-NB');
    expect(equipmentMnemonic('Ground Power Unit-140 KV')).toBe('GPU-140KV');
    expect(equipmentMnemonic('Ground Power Unit-180KV')).toBe('GPU-180KV');
    expect(equipmentMnemonic('Ground Power Unit-140 KV-Narrow Body')).toBe('GPU-140KV-NB');
    expect(equipmentMnemonic('Ground Power Unit-180KV-Wide Body')).toBe('GPU-180KV-WB');
    expect(equipmentMnemonic('Fork Lift 3 Tons')).toBe('FLT-3');
    expect(equipmentMnemonic('Towing (Long Tow to a different Apron)')).toBe('TOW-LONG');
    expect(equipmentMnemonic('Towing (Short Tow within the same apron)')).toBe('TOW-SHORT');
  });

  it('uses a short note in brackets and skips a long explanation', () => {
    expect(equipmentMnemonic('Aircraft Disinfection service (Chemical AMS 1452 (CALLA))')).toBe(
      'ADS-CALLA',
    );
    expect(equipmentMnemonic('M/Ecco/DL2CAP-2693')).toBe('MEDL2CAP-2693');
    expect(equipmentMnemonic('ACU - 01')).toBe('ACU-01');
    expect(equipmentMnemonic('Towbar-10')).toBe('TOW-10');
    expect(equipmentMnemonic('BAGGAGE TROLLEY -105')).toBe('BT-105');
    expect(equipmentMnemonic('BFL TLD - 01')).toBe('BFLTLD-01');
    expect(equipmentMnemonic('BFL Towable - 10')).toBe('BFLT-10');
    expect(equipmentMnemonic('PBB Docking (wherever applicable')).toBe('PBBD');
  });

  it('returns nothing for a blank name', () => {
    expect(equipmentMnemonic('   ')).toBe('');
  });
});

describe('resolveEquipmentMasterCode', () => {
  const taken = new Set(['ACU', 'GPU', 'PC']);

  it('fills a blank code from the name', () => {
    expect(resolveEquipmentMasterCode({ itemNo: '', description: 'Air Start Unit' }, taken)).toBe(
      'ASU',
    );
    expect(resolveEquipmentMasterCode({ itemNo: '   ', description: 'Manpower' }, taken)).toBe(
      'MAN',
    );
  });

  it('keeps a typed code and stores it in one form', () => {
    expect(resolveEquipmentMasterCode({ itemNo: 'gpu-nb', description: 'Other' }, taken)).toBe(
      'GPU-NB',
    );
    expect(normalizeEquipmentCode('pax coach')).toBe('PAX-COACH');
  });

  it('leaves both fields blank so a new row can be started', () => {
    expect(resolveEquipmentMasterCode({ itemNo: '', description: '' }, taken)).toBe('');
  });

  it('refuses a code another equipment, service, or manpower already uses', () => {
    expect(() =>
      resolveEquipmentMasterCode({ itemNo: 'gpu', description: 'Something else' }, taken),
    ).toThrow(EquipmentCodeConflict);
    try {
      resolveEquipmentMasterCode({ itemNo: 'PC', description: 'Passenger Coach' }, taken);
    } catch (error) {
      expect(error).toBeInstanceOf(EquipmentCodeConflict);
      expect((error as Error).message).toMatch(/already used/);
    }
  });

  it('adds a number when the name would repeat a code', () => {
    expect(allocateEquipmentCode('Passenger Coach', taken)).toBe('PC-2');
    expect(allocateEquipmentCode('Passenger Coach', new Set(['PC', 'PC-2']))).toBe('PC-3');
  });
});

describe('planEquipmentMasterCodes', () => {
  it('gives every row its own code, including a blank and a repeated name', () => {
    const planned = planEquipmentMasterCodes([
      { id: 'b', sortIndex: 2, itemNo: '', description: 'Load Control', },
      { id: 'a', sortIndex: 1, itemNo: 'GPU', description: 'Ground Power Unit' },
      { id: 'c', sortIndex: 3, itemNo: 'PAX COACH', description: 'Passenger Coach' },
      { id: 'd', sortIndex: 4, itemNo: 'PAX-COACH', description: 'Passenger Coach' },
      { id: 'e', sortIndex: 5, itemNo: 'BC', description: 'Blue collar' },
      { id: 'f', sortIndex: 0, itemNo: 'Push Back', description: 'Push Back' },
    ]);

    const byId = new Map(planned.map((row) => [row.id, row.code]));
    expect(byId.get('f')).toBe('PB');
    expect(byId.get('a')).toBe('GPU');
    expect(byId.get('b')).toBe('LC');
    expect(byId.get('c')).toBe('PC');
    expect(byId.get('d')).toBe('PC-2');
    expect(byId.get('e')).toBe('BC');
    expect(new Set(planned.map((row) => row.code)).size).toBe(planned.length);
  });
});
