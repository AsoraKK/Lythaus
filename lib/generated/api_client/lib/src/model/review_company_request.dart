//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'review_company_request.g.dart';

/// ReviewCompanyRequest
///
/// Properties:
/// * [representative]
/// * [domain]
/// * [status]
/// * [confirmed]
@BuiltValue()
abstract class ReviewCompanyRequest implements Built<ReviewCompanyRequest, ReviewCompanyRequestBuilder> {
  @BuiltValueField(wireName: r'representative')
  String get representative;

  @BuiltValueField(wireName: r'domain')
  String get domain;

  @BuiltValueField(wireName: r'status')
  ReviewCompanyRequestStatusEnum get status;
  // enum statusEnum {  verified,  declined,  suspended,  };

  @BuiltValueField(wireName: r'confirmed')
  bool get confirmed;

  ReviewCompanyRequest._();

  factory ReviewCompanyRequest([void updates(ReviewCompanyRequestBuilder b)]) = _$ReviewCompanyRequest;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(ReviewCompanyRequestBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<ReviewCompanyRequest> get serializer => _$ReviewCompanyRequestSerializer();
}

class _$ReviewCompanyRequestSerializer implements PrimitiveSerializer<ReviewCompanyRequest> {
  @override
  final Iterable<Type> types = const [ReviewCompanyRequest, _$ReviewCompanyRequest];

  @override
  final String wireName = r'ReviewCompanyRequest';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    ReviewCompanyRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'representative';
    yield serializers.serialize(
      object.representative,
      specifiedType: const FullType(String),
    );
    yield r'domain';
    yield serializers.serialize(
      object.domain,
      specifiedType: const FullType(String),
    );
    yield r'status';
    yield serializers.serialize(
      object.status,
      specifiedType: const FullType(ReviewCompanyRequestStatusEnum),
    );
    yield r'confirmed';
    yield serializers.serialize(
      object.confirmed,
      specifiedType: const FullType(bool),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    ReviewCompanyRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required ReviewCompanyRequestBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'representative':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.representative = valueDes;
          break;
        case r'domain':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.domain = valueDes;
          break;
        case r'status':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(ReviewCompanyRequestStatusEnum),
          ) as ReviewCompanyRequestStatusEnum;
          result.status = valueDes;
          break;
        case r'confirmed':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(bool),
          ) as bool;
          result.confirmed = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  ReviewCompanyRequest deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = ReviewCompanyRequestBuilder();
    final serializedList = (serialized as Iterable<Object?>).toList();
    final unhandled = <Object?>[];
    _deserializeProperties(
      serializers,
      serialized,
      specifiedType: specifiedType,
      serializedList: serializedList,
      unhandled: unhandled,
      result: result,
    );
    return result.build();
  }
}

class ReviewCompanyRequestStatusEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'verified')
  static const ReviewCompanyRequestStatusEnum verified = _$reviewCompanyRequestStatusEnum_verified;
  @BuiltValueEnumConst(wireName: r'declined')
  static const ReviewCompanyRequestStatusEnum declined = _$reviewCompanyRequestStatusEnum_declined;
  @BuiltValueEnumConst(wireName: r'suspended')
  static const ReviewCompanyRequestStatusEnum suspended = _$reviewCompanyRequestStatusEnum_suspended;

  static Serializer<ReviewCompanyRequestStatusEnum> get serializer => _$reviewCompanyRequestStatusEnumSerializer;

  const ReviewCompanyRequestStatusEnum._(String name): super(name);

  static BuiltSet<ReviewCompanyRequestStatusEnum> get values => _$reviewCompanyRequestStatusEnumValues;
  static ReviewCompanyRequestStatusEnum valueOf(String name) => _$reviewCompanyRequestStatusEnumValueOf(name);
}
