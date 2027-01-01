const PERMISSION_CATALOG = [
    { key: 'patients.view', group: 'Patients', label: 'View patients' },
    { key: 'patients.create', group: 'Patients', label: 'Register patients' },
    { key: 'patients.edit', group: 'Patients', label: 'Edit patient details' },
    { key: 'patients.delete', group: 'Patients', label: 'Delete patients' },

    { key: 'appointments.view', group: 'Appointments', label: 'View appointments' },
    { key: 'appointments.create', group: 'Appointments', label: 'Book appointments' },
    { key: 'appointments.update_status', group: 'Appointments', label: 'Update queue / status' },
    { key: 'appointments.delete', group: 'Appointments', label: 'Delete appointments' },

    { key: 'clinical.view', group: 'Clinical Exam', label: 'View clinical records' },
    { key: 'clinical.edit', group: 'Clinical Exam', label: 'Create / edit exam forms' },

    { key: 'pharmacy.view', group: 'Pharmacy', label: 'View inventory & bills' },
    { key: 'pharmacy.manage_inventory', group: 'Pharmacy', label: 'Add / update medicines & stock' },
    { key: 'pharmacy.billing', group: 'Pharmacy', label: 'Create purchase & sale bills' },
    { key: 'pharmacy.delete', group: 'Pharmacy', label: 'Delete pharmacy records' },

    { key: 'staff.view', group: 'Staff', label: 'View hospital staff' },
    { key: 'staff.manage', group: 'Staff', label: 'Recruit, edit & remove staff' },
    { key: 'permissions.manage', group: 'Access Control', label: 'Manage user permission matrix' },
    { key: 'analytics.view', group: 'Analytics', label: 'View analytics & metrics' },
];

const ALL_PERMISSION_KEYS = PERMISSION_CATALOG.map((p) => p.key);

const DEFAULT_ROLE_PERMISSIONS = {
    SUPER_ADMIN: ['analytics.view'],
    Admin: ALL_PERMISSION_KEYS.slice(),
    Developer: ALL_PERMISSION_KEYS.slice(),
    Doctor: [
        'patients.view', 'patients.edit',
        'appointments.view', 'appointments.update_status',
        'clinical.view', 'clinical.edit',
        'pharmacy.view',
    ],
    CONSULTANT: [
        'patients.view', 'patients.edit',
        'appointments.view', 'appointments.update_status',
        'clinical.view', 'clinical.edit',
        'pharmacy.view',
    ],
    Front_Desk: [
        'patients.view', 'patients.create', 'patients.edit',
        'appointments.view', 'appointments.create', 'appointments.update_status',
        'staff.view',
    ],
    Receptionist: [
        'patients.view', 'patients.create', 'patients.edit',
        'appointments.view', 'appointments.create', 'appointments.update_status',
        'staff.view',
    ],
};

// Effective permissions: if a user has explicit permissions stored by their Hospital Admin,
// those are authoritative (allowing the admin to both grant and revoke permissions).
// Otherwise fall back to the role defaults.
function resolveEffectivePermissions(designation, customPermissions) {
    if (designation === 'SUPER_ADMIN') {
        return ['analytics.view'];
    }
    if (Array.isArray(customPermissions) && customPermissions.length > 0) {
        return Array.from(new Set(customPermissions.filter((p) => ALL_PERMISSION_KEYS.includes(p))));
    }
    return DEFAULT_ROLE_PERMISSIONS[designation] ? DEFAULT_ROLE_PERMISSIONS[designation].slice() : [];
}

function sanitizePermissions(perms) {
    if (!Array.isArray(perms)) return [];
    return Array.from(new Set(perms.filter((p) => ALL_PERMISSION_KEYS.includes(p))));
}

module.exports = {
    PERMISSION_CATALOG,
    ALL_PERMISSION_KEYS,
    DEFAULT_ROLE_PERMISSIONS,
    resolveEffectivePermissions,
    sanitizePermissions,
};
