export interface UpdateOwnProfileInput {
  name?: string;
  phone?: string;
  photoUrl?: string | null;
}

export interface UpdateEmployeeDesignationInput {
  designation?: string;
}

export interface UpdateEmployeeAdminInput {
  name?: string;
  phone?: string;
  photoUrl?: string | null;
  departmentId?: string | null;
  designation?: string;
  joiningDate?: string;
  status?: 'active' | 'inactive';
}

export interface UploadedProfilePhoto {
  filename: string;
  mimetype: string;
  size: number;
}
