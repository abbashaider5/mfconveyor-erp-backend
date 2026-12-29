export const INQUIRY_EXPORT_FIELDS = {
  inquiryId: { label: 'Inquiry ID', sensitive: false },
  customerName: { label: 'Customer Name', sensitive: false },
  email: { label: 'Email Address', sensitive: true },
  phone: { label: 'Phone Number', sensitive: true },
  companyName: { label: 'Company Name', sensitive: false },
  address: { label: 'Address', sensitive: false },
  priority: { label: 'Priority', sensitive: false },
  status: { label: 'Status', sensitive: false },
  assignedTo: { label: 'Assigned Employee', sensitive: false },
  department: { label: 'Department', sensitive: false },
  nextFollowUpDate: { label: 'Follow-up Date', sensitive: false },
  dealAmount: { label: 'Deal Amount', sensitive: true },
  creatorRemark: { label: 'Creator Remarks', sensitive: false },
  adminRemark: { label: 'Admin Remarks', sensitive: false },
  createdAt: { label: 'Created Date', sensitive: false },
  updatedAt: { label: 'Updated Date', sensitive: false },
};

export const EXPORT_PRESETS = {
  emails: ['email'],
  phones: ['customerName', 'phone'],
  contact: ['customerName', 'email', 'phone'],
  full: Object.keys(INQUIRY_EXPORT_FIELDS),
};

export const formatAddress = (address) => {
  if (!address) return '';
  return [address.street, address.city, address.state, address.pincode, address.country]
    .filter(Boolean)
    .join(', ');
};

export const extractFieldValue = (inquiry, field, remarks = {}) => {
  switch (field) {
    case 'inquiryId': return inquiry.inquiryId || '';
    case 'customerName': return inquiry.customerName || '';
    case 'email': return inquiry.email || '';
    case 'phone': return inquiry.phone || '';
    case 'companyName': return inquiry.companyName || '';
    case 'address': return formatAddress(inquiry.address);
    case 'priority': return inquiry.priority || '';
    case 'status': return inquiry.status || '';
    case 'assignedTo': return inquiry.assignedTo?.name || '';
    case 'department': return inquiry.department?.name || '';
    case 'nextFollowUpDate': return inquiry.nextFollowUpDate ? new Date(inquiry.nextFollowUpDate).toISOString() : '';
    case 'dealAmount': return inquiry.dealClosure?.amount ?? inquiry.dealClosure?.amount ?? '';
    case 'creatorRemark': return remarks.creatorRemark || '';
    case 'adminRemark': return remarks.adminRemark || '';
    case 'createdAt': return inquiry.createdAt ? new Date(inquiry.createdAt).toISOString() : '';
    case 'updatedAt': return inquiry.updatedAt ? new Date(inquiry.updatedAt).toISOString() : '';
    default: return '';
  }
};

export const hasSensitiveFields = (fields) =>
  fields.some((f) => INQUIRY_EXPORT_FIELDS[f]?.sensitive);
